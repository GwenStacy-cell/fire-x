/* ==========================================================================
   ATHENA PRIME — AUTONOMOUS DEFENSE MATRIX & COMMUNITY DASHBOARD CONTROLLER
   100% matched to src/web/api.js routes/schemas and web/index.html IDs.
   Includes 6-theme Theme Selector, Mobile Drawer, Hybrid Channels & Roles,
   Vibrant Multi-Color Animated Cards, and Complete Feature Parity.
   ========================================================================== */

(() => {
  'use strict';

  // --------------------------------------------------------------------------
  // SAFE DOM HELPERS (Zero unguarded .innerHTML calls)
  // --------------------------------------------------------------------------
  const $ = (id) => document.getElementById(id);
  const setHTML = (id, html) => {
    const el = typeof id === 'string' ? $(id) : id;
    if (el) el.innerHTML = html;
  };
  const setText = (id, text) => {
    const el = typeof id === 'string' ? $(id) : id;
    if (el) el.textContent = text == null ? '' : String(text);
  };
  const setVal = (id, val) => {
    const el = typeof id === 'string' ? $(id) : id;
    if (el) el.value = val == null ? '' : String(val);
  };
  const setChecked = (id, val) => {
    const el = typeof id === 'string' ? $(id) : id;
    if (el) el.checked = Boolean(val);
  };
  const isChecked = (id) => Boolean($(id)?.checked);
  const cleanId = (v) => String(v || '').replace(/[<#@&!>]/g, '').trim();
  const hybridVal = (selId, inpId) => cleanId($(inpId)?.value) || cleanId($(selId)?.value) || '';

  const escHtml = (s) =>
    String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');

  const cleanEmojiText = (s) =>
    String(s ?? '')
      .replace(/<a?:target_blink:\d+>/gi, '◆')
      .replace(/:target_blink:/gi, '◆')
      .replace(/<a?:([a-zA-Z0-9_]+):(\d+)>/g, '')
      .replace(/^\s*-#\s*/gm, '')
      .replace(/[*_`~]/g, '')
      .replace(/\s{2,}/g, ' ')
      .trim();

  const renderDiscordText = (s) => {
    const raw = String(s ?? '').replace(/^\s*-#\s*/gm, '');
    const tokens = [];
    const tokenized = raw
      .replace(/<a?:target_blink:\d+>/gi, '◆')
      .replace(/:target_blink:/gi, '◆')
      .replace(/<(a?):([a-zA-Z0-9_]+):(\d+)>/g, (_, anim, _name, id) => {
        const idx = tokens.length;
        const ext = anim ? 'gif' : 'webp';
        tokens.push(
          `<img src="https://cdn.discordapp.com/emojis/${id}.${ext}?size=32&quality=lossless" alt="" aria-hidden="true" loading="lazy" class="discord-inline-emoji" onerror="this.remove()" />`
        );
        return `@@DISCORDEJ_${idx}@@`;
      });
    let escaped = escHtml(tokenized)
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/__([^_]+)__/g, '$1');
    tokens.forEach((html, idx) => {
      escaped = escaped.replace(`@@DISCORDEJ_${idx}@@`, html);
    });
    return escaped;
  };

  const COLOR_ACCENTS = [
    'cmd-accent-cyan',
    'cmd-accent-emerald',
    'cmd-accent-violet',
    'cmd-accent-amber',
    'cmd-accent-crimson',
    'cmd-accent-sky',
    'cmd-accent-pink',
  ];
  const pickAccent = (idx) => COLOR_ACCENTS[Math.abs(Number(idx) || 0) % COLOR_ACCENTS.length];

  // --------------------------------------------------------------------------
  // GLOBAL STATE
  // --------------------------------------------------------------------------
  const state = {
    authenticated: false,
    user: null,
    guilds: [],
    currentGuildId: null,
    guildData: null,
    guildChannels: [],
    guildRoles: [],
    activeView: 'showcase',
    theme: 'dark',
    wlFilter: 'all',
    shieldFilter: 'all',
    shieldSearch: '',
    sectrackPaused: false,
    guildStateSeq: 0,
    guildStateAbort: null,
    lastSyncAt: null,
    quickFindIdx: -1,
    publicCommands: null,
    cmdMode: 'individual',
    cmdSearch: '',
    cmdCategory: 'all',
    cmdDomain: 'all',
    cmdLetter: 'all',
    cmdClearance: 'all',
    cmdConfigurableOnly: false,
    cmdSlashOnly: false,
    availableBotCommands: [],
    pendingScrollTarget: null,
    generalDraft: {
      authRoles: { admin: [], mod: [], staff: [] },
      ignoredChannels: [],
      ignoredCategories: [],
    },
    jtcDraft: { bumpRoleIds: [] },
    serverManagerDraft: { gameIds: [], gameNames: {} },
    personaAiChannelIds: [],
    ticketsDraft: {
      staffRoleIds: [],
      closeTicketRoleIds: [],
      panelOptions: [],
    },
    autoroleDraft: {
      humanRoles: [],
      botRoles: [],
      vanityRoles: [],
    },
    reactionDraftEntries: [],
    sectrackTimer: null,
    particleColorRgb: '0, 240, 255',
    ownerStatus: null,
    ownerData: null,
    ownerSearch: '',
  };

  // --------------------------------------------------------------------------
  // THEME ENGINE (Dark default + Olympus, Hellfire, Midnight, Emerald, Crimson, Ocean, Light)
  // --------------------------------------------------------------------------
  const THEMES = ['dark', 'olympus', 'inferno', 'midnight', 'emerald', 'crimson', 'ocean', 'light'];
  const THEME_LABELS = {
    dark: 'ATHENA AEGIS • CYBER DARK',
    olympus: 'MOUNT OLYMPUS • IMPERIAL GOLD',
    inferno: 'HADES TARTARUS • HELLFIRE SPARKS',
    midnight: 'NYX ASTRAL • MIDNIGHT VIOLET',
    emerald: 'ARTEMIS GROVE • EMERALD SANCTUARY',
    crimson: 'ARES PHALANX • SPARTAN CRIMSON',
    ocean: 'POSEIDON TRIDENT • ABYSSAL OCEAN',
    light: 'ACROPOLIS • MARBLE LIGHT',
  };

  function syncParticleColorFromCss() {
    try {
      const raw = getComputedStyle(document.documentElement).getPropertyValue('--rgb-primary-container').trim();
      if (raw) {
        const parts = raw.split(/\s+/).filter(Boolean).slice(0, 3);
        if (parts.length === 3) state.particleColorRgb = parts.join(', ');
      }
    } catch {
      state.particleColorRgb = '0, 240, 255';
    }
  }

  function applyTheme(themeName, quiet = false) {
    const t = THEMES.includes(themeName) ? themeName : 'dark';
    state.theme = t;
    document.documentElement.setAttribute('data-theme', t);
    document.documentElement.classList.toggle('dark', t !== 'light');
    try { localStorage.setItem('athena_dash_theme', t); } catch { /* ignore */ }

    const sel = $('themeSelector');
    if (sel && sel.value !== t) sel.value = t;

    document.querySelectorAll('[data-theme-pick]').forEach((btn) => {
      const active = btn.getAttribute('data-theme-pick') === t;
      if (btn.classList.contains('realm-pill')) {
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      } else {
        btn.classList.toggle('ring-2', active);
        btn.classList.toggle('ring-offset-2', active);
        btn.classList.toggle('scale-125', active);
      }
    });

    requestAnimationFrame(syncParticleColorFromCss);
    if (!quiet) showToast(`Theme switched to ${THEME_LABELS[t] || t.toUpperCase()}`, 'success');
  }

  function initThemeSystem() {
    let saved = 'dark';
    try { saved = localStorage.getItem('athena_dash_theme') || 'olympus'; } catch { /* ignore */ }
    applyTheme(saved, true);

    $('themeSelector')?.addEventListener('change', (e) => applyTheme(e.target.value));
    document.querySelectorAll('[data-theme-pick]').forEach((btn) => {
      btn.addEventListener('click', () => applyTheme(btn.getAttribute('data-theme-pick')));
    });
  }

  // --------------------------------------------------------------------------
  // TOAST NOTIFICATIONS
  // --------------------------------------------------------------------------
  let toastTimeout = null;
  function showToast(msg, type = 'success') {
    const banner = $('toastBanner');
    const icon = $('toastIcon');
    if (!banner) return;
    setText('toastMessage', msg);

    banner.classList.remove(
      'bg-secondary-container', 'text-on-secondary-container',
      'bg-error-container', 'text-on-error-container',
      'bg-primary-container', 'text-on-primary'
    );
    if (type === 'error') {
      banner.classList.add('bg-error-container', 'text-on-error-container');
      if (icon) icon.textContent = 'error';
    } else if (type === 'info') {
      banner.classList.add('bg-primary-container', 'text-on-primary');
      if (icon) icon.textContent = 'info';
    } else {
      banner.classList.add('bg-secondary-container', 'text-on-secondary-container');
      if (icon) icon.textContent = 'verified';
    }

    banner.classList.remove('opacity-0', 'pointer-events-none', 'translate-y-[-10px]');
    clearTimeout(toastTimeout);
    toastTimeout = setTimeout(() => {
      banner.classList.add('opacity-0', 'pointer-events-none', 'translate-y-[-10px]');
    }, 3400);
  }

  // --------------------------------------------------------------------------
  // API CLIENT
  // --------------------------------------------------------------------------
  async function api(url, opts = {}) {
    const headers = { ...(opts.headers || {}) };
    if (opts.body && typeof opts.body === 'object' && !(opts.body instanceof FormData)) {
      headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(opts.body);
    }
    const res = await fetch(url, { credentials: 'include', ...opts, headers });
    const data = await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }));
    if (!res.ok || data.ok === false) {
      throw new Error(data.error || `Request failed (${res.status})`);
    }
    return data;
  }

  async function copyToClipboard(text, label = 'Copied') {
    try {
      await navigator.clipboard.writeText(String(text));
      showToast(`${label}: ${text}`, 'info');
    } catch {
      showToast(String(text), 'info');
    }
  }

  // --------------------------------------------------------------------------
  // MOBILE DRAWER NAVIGATION
  // --------------------------------------------------------------------------
  function openMobileDrawer() {
    const sb = $('appSidebar');
    const bd = $('mobileDrawerBackdrop');
    if (sb) {
      sb.classList.remove('hidden');
      sb.classList.add('flex', 'drawer-open');
    }
    bd?.classList.remove('hidden');
    if (window.innerWidth < 1024) document.body.style.overflow = 'hidden';
  }

  function closeMobileDrawer() {
    const sb = $('appSidebar');
    const bd = $('mobileDrawerBackdrop');
    bd?.classList.add('hidden');
    document.body.style.overflow = '';
    if (sb) {
      sb.classList.remove('drawer-open');
      if (window.innerWidth < 1024) {
        sb.classList.add('hidden');
        sb.classList.remove('flex');
      }
    }
  }

  function initDrawerControls() {
    $('mobileMenuBtn')?.addEventListener('click', openMobileDrawer);
    $('mobileDockMoreBtn')?.addEventListener('click', openMobileDrawer);
    $('mobileDrawerCloseBtn')?.addEventListener('click', closeMobileDrawer);
    $('mobileDrawerBackdrop')?.addEventListener('click', closeMobileDrawer);
    window.addEventListener('resize', () => {
      if (window.innerWidth >= 1024) {
        $('appSidebar')?.classList.remove('hidden', 'drawer-open');
        $('appSidebar')?.classList.add('flex');
        $('mobileDrawerBackdrop')?.classList.add('hidden');
        document.body.style.overflow = '';
      } else if (!$('appSidebar')?.classList.contains('drawer-open')) {
        $('appSidebar')?.classList.add('hidden');
      }
    });
  }

  // --------------------------------------------------------------------------
  // PUBLIC SHOWCASE ANIMATIONS & FEATURE MATRIX
  // --------------------------------------------------------------------------
  const TIMELINE_STAGES = {
    1: {
      badge: 'STEP 01',
      latency: '0.00ms Intercept',
      title: '0ms TCP Wiretap',
      description: 'Raw gateway packet inspection listens directly on WebSocket heartbeat buffers before standard bot handlers deserialize payloads.',
      vector: 'RAW_WEBSOCKET_INSPECT',
    },
    2: {
      badge: 'STEP 02',
      latency: '0.18ms Match',
      title: 'O(1) Whitelist Hash Check',
      description: 'Incoming actor user IDs and role memberships resolve against a constant-time in-memory Set rather than slow database lookups.',
      vector: 'MEMORY_HASH_LOOKUP',
    },
    3: {
      badge: 'STEP 03',
      latency: '8.40ms TLS Shoot',
      title: '16-Socket Raw TLS + 8-Session H2 Shoot',
      description: 'Athena Prime holds 16 persistent raw TLS sockets and 8 HTTP/2 sessions to Discord REST endpoints, stripping roles or banning raiders in milliseconds with instant H2 → TLS failover.',
      vector: 'RAW_H2_TLS_PIPELINE',
    },
    4: {
      badge: 'STEP 04',
      latency: '18.2ms Repair',
      title: 'Time-Machine Self-Healing',
      description: 'Encrypted schema snapshots automatically rebuild nuked channels, permission overwrites, and category trees before staff react.',
      vector: 'SNAPSHOT_RESTORE',
    },
    5: {
      badge: 'STEP 05',
      latency: '84.0ms Quarantine',
      title: 'Quarantine & Forensics Commit',
      description: 'Residual alt accounts enter Containment Vault isolation while full audit forensics persist to MongoDB and live dashboard telemetry.',
      vector: 'FORENSIC_COMMIT',
    },
  };

  const FEATURE_MATRICES = {
    nuke: [
      { accent: 'cmd-accent-cyan', icon: 'gpp_good', tag: '34 MODULES', title: 'Complete Anti-Nuke Grid', desc: 'Guards channels, roles, webhooks, emojis, bans, kicks, timeouts, onboarding, vanity URL, prunes, bots, permissions, and threads simultaneously.' },
      { accent: 'cmd-accent-amber', icon: 'bolt', tag: 'H2 + TLS POOL', title: '16 TLS + 8 H2 Raw Shooter', desc: 'Bypass standard REST queueing during active nukes with persistent HTTP/2 primary sessions and instant Raw TLS failover.' },
      { accent: 'cmd-accent-emerald', icon: 'restore', tag: 'AUTO-HEAL', title: 'Snapshot Time Machine', desc: 'Automatic backups capture channel hierarchy, permission overwrites, and roles for rapid server restoration.' },
    ],
    telemetry: [
      { accent: 'cmd-accent-violet', icon: 'radar', tag: '!SECTRACK', title: 'Live Activity Radar', desc: 'Tracks recent destructive actions, actor strike counts, ban velocity, and threat spikes in real time.' },
      { accent: 'cmd-accent-sky', icon: 'manage_history', tag: '13 LOG STREAMS', title: 'Unified Audit Telemetry', desc: 'Streams edits, deletions, joins, voice hops, webhooks, invites, and bans into dedicated organized channels.' },
      { accent: 'cmd-accent-crimson', icon: 'crisis_alert', tag: 'FORENSICS', title: 'Incident Dossier Vault', desc: 'Stores actor IDs, timestamps, targeted entities, and automated mitigation actions for compliance review.' },
    ],
    automod: [
      { accent: 'cmd-accent-crimson', icon: 'link_off', tag: 'ANTI-INVITE', title: 'Invite & Scam Blocker', desc: 'Neutralizes unauthorized Discord invites and malicious external links in real time with role/channel bypasses.' },
      { accent: 'cmd-accent-amber', icon: 'speed', tag: 'ANTI-SPAM', title: 'Raid & Flood Control', desc: 'Stops rapid message floods, mass mentions, @everyone blasts, and duplicate copypasta bursts.' },
      { accent: 'cmd-accent-pink', icon: 'psychology', tag: 'AI SHIELD', title: 'Smart Containment', desc: 'Routes rule breakers cleanly into progressive warning or Quarantine containment without cluttering staff chat.' },
    ],
    tagdrag: [
      { accent: 'cmd-accent-emerald', icon: 'headset_mic', tag: 'VC GATE', title: 'Tagged Channel Drag', desc: 'Pulls clan-tagged or identity-server members into voice chat automatically with interval sync.' },
      { accent: 'cmd-accent-sky', icon: 'record_voice_over', tag: 'JTC & TIERS', title: 'Dynamic Voice Lobbies', desc: 'Creates instant Join-to-Create temporary voice rooms plus ranked !tier voice hubs and live status subtitles.' },
      { accent: 'cmd-accent-violet', icon: 'badge', tag: 'VOICE ROLE', title: 'Temporary Voice Role', desc: 'Grants a live role only while members are active inside voice chat for text-in-voice privacy.' },
    ],
    sentinel: [
      { accent: 'cmd-accent-cyan', icon: 'shield_lock', tag: 'GATEKEEPER', title: 'New Account Gatekeeper', desc: 'Filters zero-avatar or freshly created alt accounts with quarantine, kick, or ban enforcement.' },
      { accent: 'cmd-accent-amber', icon: 'pin', tag: '2FA DISARM', title: 'Owner Challenge Gate', desc: 'Critical matrix disarms require Server Owner verification and 2FA OTP / confirmation phrase checks.' },
      { accent: 'cmd-accent-emerald', icon: 'sync', tag: 'ZERO DRIFT', title: 'Direct DB Binding', desc: 'Every web dashboard toggle writes using exact Discord Snowflake IDs — immediately live inside bot handlers.' },
    ],
  };

  function bindTimelineAndMatrix() {
    document.querySelectorAll('.timeline-step-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const s = TIMELINE_STAGES[Number(btn.dataset.step) || 1];
        document.querySelectorAll('.timeline-step-btn').forEach((b) => {
          const on = b === btn;
          b.classList.toggle('bg-primary-container', on);
          b.classList.toggle('text-on-primary', on);
          b.classList.toggle('font-bold', on);
          b.classList.toggle('text-on-surface-variant', !on);
        });
        setText('stepBadge', s.badge);
        setText('stepLatency', s.latency);
        setText('stepTitle', s.title);
        setText('stepDescription', s.description);
        setText('stepVector', s.vector);
      });
    });

    const renderMatrixTab = (tab) => {
      const items = FEATURE_MATRICES[tab] || FEATURE_MATRICES.nuke;
      document.querySelectorAll('.matrix-tab-btn').forEach((b) => {
        const on = b.dataset.tab === tab;
        b.classList.toggle('bg-primary-container', on);
        b.classList.toggle('text-on-primary', on);
        b.classList.toggle('font-bold', on);
        b.classList.toggle('bg-surface-container-high', !on);
        b.classList.toggle('text-on-surface-variant', !on);
      });
      setHTML(
        'featureMatrixContent',
        items
          .map(
            (c, i) => `
          <div class="cmd-card ${c.accent} rounded-xl p-5 space-y-2.5 card-hover" style="--i:${i}">
            <div class="flex items-center justify-between">
              <span class="material-symbols-outlined text-[24px] text-primary-container">${escHtml(c.icon)}</span>
              <span class="font-mono text-[10px] font-bold px-2 py-0.5 rounded-full bg-surface-container-lowest/90 border border-outline-variant/25 text-primary uppercase">${escHtml(c.tag)}</span>
            </div>
            <h3 class="text-base font-semibold text-on-surface">${escHtml(c.title)}</h3>
            <p class="text-xs text-on-surface-variant leading-relaxed">${escHtml(c.desc)}</p>
          </div>`
          )
          .join('')
      );
    };

    document.querySelectorAll('.matrix-tab-btn').forEach((b) => {
      b.addEventListener('click', () => renderMatrixTab(b.dataset.tab));
    });
    renderMatrixTab('nuke');
  }

  function initAmbientSparks(reducedMotion) {
    const canvas = $('ambient-fx-canvas');
    if (!canvas || reducedMotion) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let vw = 0;
    let vh = 0;
    const resize = () => {
      vw = canvas.width = window.innerWidth;
      vh = canvas.height = window.innerHeight;
    };
    resize();
    window.addEventListener('resize', resize, { passive: true });

    const mobileView = () => window.innerWidth < 640;
    const sparkPalette = [
      '255, 240, 185',
      '255, 192, 76',
      '255, 108, 28',
      '255, 52, 34',
    ];

    const spawnEmber = (randomY = false, originX = null, originY = null, burst = false) => {
      const fastSpark = burst || Math.random() > 0.42;
      const maxLife = burst ? (34 + Math.random() * 38) : (fastSpark ? (85 + Math.random() * 110) : (130 + Math.random() * 145));
      return {
        x: originX !== null ? originX : Math.random() * (vw || 1200),
        y: originY !== null ? originY : (randomY ? Math.random() * (vh || 800) : (vh || 800) + Math.random() * 55),
        vx: burst ? (Math.random() - 0.5) * 4.2 : (Math.random() - 0.5) * (fastSpark ? 1.15 : 0.55),
        vy: burst ? -(1.4 + Math.random() * 3.4) : -(fastSpark ? (1.35 + Math.random() * 2.55) : (0.52 + Math.random() * 1.15)),
        size: burst ? (1.1 + Math.random() * 2.1) : (fastSpark ? (0.85 + Math.random() * 1.75) : (1.3 + Math.random() * 2.4)),
        life: burst ? maxLife : Math.random() * maxLife,
        maxLife,
        phase: Math.random() * Math.PI * 2,
        freq: 0.024 + Math.random() * 0.045,
        turbulence: 0.3 + Math.random() * 0.65,
        color: sparkPalette[Math.floor(Math.random() * sparkPalette.length)],
        streak: fastSpark,
        star: Math.random() > 0.68,
        burst,
      };
    };

    const spawnAsh = (randomY = true) => ({
      x: Math.random() * (vw || 1200),
      y: randomY ? Math.random() * (vh || 800) : (vh || 800) + Math.random() * 35,
      vx: (Math.random() - 0.5) * 0.55,
      vy: -(0.32 + Math.random() * 0.72),
      size: 1.4 + Math.random() * 2.3,
      rot: Math.random() * Math.PI,
      dRot: (Math.random() - 0.5) * 0.04,
      phase: Math.random() * Math.PI * 2,
      alpha: 0.22 + Math.random() * 0.28,
    });

    const spawnPlume = () => ({
      x: Math.random() * (vw || 1200),
      y: (vh || 800) - Math.random() * ((vh || 800) * 0.14),
      vy: -(0.35 + Math.random() * 0.55),
      r: (mobileView() ? 45 : 75) + Math.random() * 85,
      life: Math.random() * 120,
      maxLife: 110 + Math.random() * 80,
      hot: Math.random() > 0.5,
    });

    const maxBase = mobileView() ? 30 : 66;
    const embers = Array.from({ length: maxBase }, () => spawnEmber(true));
    const ashFlakes = Array.from({ length: mobileView() ? 10 : 22 }, () => spawnAsh(true));
    const plumes = Array.from({ length: mobileView() ? 5 : 10 }, spawnPlume);
    const bursts = [];

    const drawStarburst = (x, y, radius, rgb, alpha) => {
      ctx.strokeStyle = `rgba(${rgb}, ${alpha})`;
      ctx.lineWidth = 1.15;
      ctx.beginPath();
      ctx.moveTo(x - radius, y);
      ctx.lineTo(x + radius, y);
      ctx.moveTo(x, y - radius);
      ctx.lineTo(x, y + radius);
      ctx.stroke();
    };

    let lastMoveSpawn = 0;
    window.addEventListener('pointermove', (ev) => {
      if (state.theme !== 'inferno' && state.theme !== 'olympus') return;
      const now = performance.now();
      if (now - lastMoveSpawn < 55 || bursts.length > 56) return;
      lastMoveSpawn = now;
      bursts.push(spawnEmber(false, ev.clientX, ev.clientY, true));
    }, { passive: true });

    window.addEventListener('pointerdown', (ev) => {
      if (state.theme !== 'inferno' && state.theme !== 'olympus') return;
      if (bursts.length > 72) return;
      const n = state.theme === 'inferno' ? 14 : 9;
      for (let i = 0; i < n; i += 1) {
        bursts.push(spawnEmber(false, ev.clientX, ev.clientY, true));
      }
    }, { passive: true });

    let t = 0;
    const frame = () => {
      if (!document.hidden) {
        if (!vw || !vh) resize();
        t += 1;
        ctx.clearRect(0, 0, vw, vh);
        const theme = state.theme;
        const inferno = theme === 'inferno';
        const olympus = theme === 'olympus';
        const activeCount = inferno ? embers.length : (olympus ? Math.floor(embers.length * 0.62) : Math.floor(embers.length * 0.34));
        const primaryRgb = state.particleColorRgb || '0, 240, 255';

        /* Layer A: Smoldering dark volcanic ash cinders (Hellfire depth) */
        if (inferno) {
          ctx.save();
          ctx.globalCompositeOperation = 'source-over';
          for (let i = 0; i < ashFlakes.length; i += 1) {
            const a = ashFlakes[i];
            a.x += a.vx + Math.sin(t * 0.02 + a.phase) * 0.4;
            a.y += a.vy;
            a.rot += a.dRot;
            if (a.y < -18) {
              ashFlakes[i] = spawnAsh(false);
              continue;
            }
            ctx.save();
            ctx.translate(a.x, a.y);
            ctx.rotate(a.rot);
            ctx.fillStyle = `rgba(42, 16, 12, ${a.alpha})`;
            ctx.strokeStyle = `rgba(255, 88, 26, ${a.alpha * 0.55})`;
            ctx.lineWidth = 0.7;
            ctx.fillRect(-a.size * 0.5, -a.size * 0.3, a.size, a.size * 0.6);
            ctx.strokeRect(-a.size * 0.5, -a.size * 0.3, a.size, a.size * 0.6);
            ctx.restore();
          }
          ctx.restore();
        }

        ctx.save();
        ctx.globalCompositeOperation = inferno || olympus ? 'lighter' : 'source-over';

        /* Layer B: Rising bottom magma heat plumes (Hellfire hearth shimmer) */
        if (inferno) {
          for (let i = 0; i < plumes.length; i += 1) {
            const pl = plumes[i];
            pl.y += pl.vy;
            pl.life -= 1;
            if (pl.life <= 0 || pl.y < vh * 0.62) {
              plumes[i] = spawnPlume();
              continue;
            }
            const ratio = Math.sin((pl.life / pl.maxLife) * Math.PI);
            const g = ctx.createRadialGradient(pl.x, pl.y, 0, pl.x, pl.y, pl.r);
            g.addColorStop(0, pl.hot ? `rgba(255, 118, 32, ${0.11 * ratio})` : `rgba(255, 48, 32, ${0.09 * ratio})`);
            g.addColorStop(1, 'rgba(0, 0, 0, 0)');
            ctx.fillStyle = g;
            ctx.beginPath();
            ctx.arc(pl.x, pl.y, pl.r, 0, Math.PI * 2);
            ctx.fill();
          }
        }

        /* Layer C: Shooting Sparks / Golden Olympus Motes / Hellenic Theme Particles */
        for (let i = 0; i < activeCount; i += 1) {
          const p = embers[i];
          const spartan = theme === 'crimson';
          const astral = theme === 'midnight';
          const speedScale = inferno ? 1 : (spartan ? 0.55 : (olympus ? 0.38 : 0.28));
          p.x += (p.vx + Math.sin(t * p.freq + p.phase) * (inferno ? p.turbulence : 0.24)) * speedScale;
          p.y += p.vy * speedScale;
          p.life -= inferno ? 1 : (spartan ? 0.62 : 0.42);

          if (p.y < -30 || p.life <= 0) {
            embers[i] = spawnEmber(false);
            continue;
          }

          const alphaLife = Math.min(1, p.life / (p.maxLife * 0.32));
          const flicker = inferno ? (0.72 + Math.sin(t * 0.22 + p.phase) * 0.28) : (0.65 + Math.sin(t * 0.08 + p.phase) * 0.35);
          const baseVis = inferno ? (0.36 + alphaLife * 0.62) : (olympus ? (0.19 + alphaLife * 0.34) : (spartan ? (0.2 + alphaLife * 0.32) : (0.1 + alphaLife * 0.16)));
          const alpha = baseVis * flicker;

          let colorRgb = primaryRgb;
          if (inferno) colorRgb = p.color;
          else if (olympus) colorRgb = i % 3 === 0 ? '255, 244, 210' : '245, 185, 66';
          else if (spartan) colorRgb = i % 3 === 0 ? '251, 191, 36' : '251, 113, 133';
          else if (astral) colorRgb = i % 2 === 0 ? '216, 180, 254' : '56, 239, 212';

          if ((inferno || spartan) && p.streak) {
            ctx.strokeStyle = `rgba(${colorRgb}, ${Math.min(1, alpha * (inferno ? 0.92 : 0.65))})`;
            ctx.lineWidth = Math.max(0.85, p.size * 0.78);
            ctx.beginPath();
            ctx.moveTo(p.x, p.y);
            ctx.lineTo(p.x - p.vx * 2.8, p.y - p.vy * 4.2);
            ctx.stroke();
          }

          if ((inferno || olympus || spartan) && p.size > 1.55) {
            ctx.fillStyle = `rgba(${colorRgb}, ${alpha * 0.24})`;
            ctx.beginPath();
            ctx.arc(p.x, p.y, p.size * 2.8, 0, Math.PI * 2);
            ctx.fill();
          }

          if ((olympus || astral) && p.star && flicker > 0.78) {
            drawStarburst(p.x, p.y, p.size * 3.1, colorRgb, alpha * 0.85);
          }

          ctx.fillStyle = `rgba(${colorRgb}, ${Math.min(1, alpha)})`;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
          ctx.fill();
        }

        /* Layer D: Interactive Forge Bursts & Golden Starburst Trails */
        if ((inferno || olympus) && bursts.length) {
          for (let i = bursts.length - 1; i >= 0; i -= 1) {
            const b = bursts[i];
            b.x += b.vx;
            b.y += b.vy * (inferno ? 1 : 0.45);
            b.vy -= inferno ? 0.035 : 0.01;
            b.vx *= 0.978;
            b.life -= 1;
            if (b.life <= 0) {
              bursts.splice(i, 1);
              continue;
            }
            const a = Math.max(0, b.life / b.maxLife);
            if (inferno) {
              ctx.strokeStyle = `rgba(${b.color}, ${a * 0.95})`;
              ctx.lineWidth = Math.max(0.85, b.size * 0.8);
              ctx.beginPath();
              ctx.moveTo(b.x, b.y);
              ctx.lineTo(b.x - b.vx * 2.8, b.y - b.vy * 2.8);
              ctx.stroke();
              ctx.fillStyle = `rgba(255, 240, 185, ${a})`;
              ctx.beginPath();
              ctx.arc(b.x, b.y, b.size * 0.95, 0, Math.PI * 2);
              ctx.fill();
            } else {
              drawStarburst(b.x, b.y, b.size * 2.8, '255, 224, 140', a * 0.9);
            }
          }
        }
        ctx.restore();
      }
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }

  function initParticles() {
    const reducedMotion = Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    initAmbientSparks(reducedMotion);

    const canvas = $('particles-canvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx || reducedMotion) return;
    let width = 0;
    let height = 0;
    const resize = () => {
      const p = canvas.parentElement;
      if (!p) return;
      width = canvas.width = p.clientWidth;
      height = canvas.height = p.clientHeight;
    };
    resize();
    window.addEventListener('resize', resize, { passive: true });
    const count = window.innerWidth < 640 ? 22 : 42;
    const fireColors = ['255, 236, 172', '255, 174, 56', '255, 92, 26', '255, 42, 62'];
    const dots = Array.from({ length: count }, (_, idx) => ({
      x: Math.random() * (width || 800),
      y: Math.random() * (height || 400),
      vx: (Math.random() - 0.5) * 0.55,
      vy: (Math.random() - 0.5) * 0.55,
      rise: -(0.9 + Math.random() * 2.3),
      r: Math.random() * 2 + 0.85,
      fireRgb: fireColors[idx % fireColors.length],
    }));
    const tick = () => {
      if (!document.hidden) {
        if (!width || !height) resize();
        ctx.clearRect(0, 0, width, height);
        const rgb = state.particleColorRgb || '0, 240, 255';
        const inferno = state.theme === 'inferno';
        const olympus = state.theme === 'olympus';

        if (inferno) {
          const baseFlame = ctx.createLinearGradient(0, height * 0.65, 0, height);
          baseFlame.addColorStop(0, 'rgba(255, 58, 18, 0)');
          baseFlame.addColorStop(1, 'rgba(255, 68, 18, 0.16)');
          ctx.fillStyle = baseFlame;
          ctx.fillRect(0, height * 0.65, width, height * 0.35);

          ctx.save();
          ctx.globalCompositeOperation = 'lighter';
          for (let i = 0; i < dots.length; i += 1) {
            const d = dots[i];
            const sway = Math.sin((d.y + i * 17) * 0.028) * 0.45;
            d.x += d.vx + sway;
            d.y += d.rise;
            if (d.y < -14 || d.x < -14 || d.x > width + 14) {
              d.x = Math.random() * (width || 800);
              d.y = (height || 400) + Math.random() * 18;
            }
            ctx.strokeStyle = `rgba(${d.fireRgb}, 0.68)`;
            ctx.lineWidth = Math.max(0.75, d.r * 0.72);
            ctx.beginPath();
            ctx.moveTo(d.x, d.y);
            ctx.lineTo(d.x - sway * 2, d.y - d.rise * 2.8);
            ctx.stroke();

            ctx.fillStyle = `rgba(${d.fireRgb}, 0.24)`;
            ctx.beginPath();
            ctx.arc(d.x, d.y, d.r * 2.6, 0, Math.PI * 2);
            ctx.fill();

            ctx.fillStyle = `rgba(${d.fireRgb}, 0.9)`;
            ctx.beginPath();
            ctx.arc(d.x, d.y, d.r, 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.restore();
        } else {
          for (let i = 0; i < dots.length; i += 1) {
            const d = dots[i];
            d.x += d.vx;
            d.y += d.vy;
            if (d.x < 0 || d.x > width) d.vx *= -1;
            if (d.y < 0 || d.y > height) d.vy *= -1;
            ctx.fillStyle = `rgba(${rgb}, ${olympus ? 0.68 : 0.55})`;
            ctx.beginPath();
            ctx.arc(d.x, d.y, d.r, 0, Math.PI * 2);
            ctx.fill();
            for (let j = i + 1; j < dots.length; j += 1) {
              const e = dots[j];
              const dx = d.x - e.x;
              const dy = d.y - e.y;
              const dist = Math.hypot(dx, dy);
              if (dist < 115) {
                ctx.strokeStyle = `rgba(${rgb}, ${(1 - dist / 115) * (olympus ? 0.22 : 0.16)})`;
                ctx.lineWidth = 1;
                ctx.beginPath();
                ctx.moveTo(d.x, d.y);
                ctx.lineTo(e.x, e.y);
                ctx.stroke();
              }
            }
          }
        }
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  // --------------------------------------------------------------------------
  // COMMAND ARMORY (GET /api/public/commands)
  // --------------------------------------------------------------------------
  const MODULE_TO_VIEW = {
    security: 'overview',
    antinuke: 'overview',
    whitelist: 'access',
    automod: 'controls',
    sectrack: 'sectrack',
    quarantine: 'quarantine',
    tickets: 'tickets',
    welcome: 'welcome',
    logs: 'serverlogs',
    serverlogs: 'serverlogs',
    autorole: 'autorole',
    verify: 'verify',
    counting: 'counting',
    leveling: 'leveling',
    reactionroles: 'reactionroles',
    ccmd: 'ccmds',
    customcommands: 'ccmds',
    stats: 'serverstats',
    serverstats: 'serverstats',
    autoreact: 'autoreact',
    media: 'media',
    ai: 'persona',
    morning: 'morning',
    voice: 'jtc',
    jtc: 'jtc',
    triggers: 'triggers',
    moderation: 'general',
    utility: 'general',
    general: 'general',
  };

  function inferClearance(mod) {
    const id = `${mod.id || ''} ${mod.category || ''} ${mod.label || ''}`.toLowerCase();
    if (/antinuke|security|whitelist|quarantine|owner|disarm|backup|snapshot/.test(id)) return 'owner';
    if (/ticket|welcome|logs|serverlogs|verify|autorole|ccmd|general|admin|config|reaction/.test(id)) return 'admin';
    if (/mod|warn|ban|kick|mute|purge|automod/.test(id)) return 'mod';
    if (/ai|persona|voice|jtc|music|tier/.test(id)) return 'ai';
    return 'community';
  }

  async function loadPublicCommands(force = false) {
    if (state.publicCommands && !force) return state.publicCommands;
    try {
      const res = await api('/api/public/commands');
      state.publicCommands = res;
      state.availableBotCommands = res.commandNames || [];
      setHTML(
        'ccTargetCommandsList',
        state.availableBotCommands.map((c) => `<option value="${escHtml(c)}"></option>`).join('')
      );
      if ($('cmdTriggersCount')) setText('cmdTriggersCount', res.totalTriggers || res.totalCommands || '—');
      if ($('cmdTriggerInline')) setText('cmdTriggerInline', `${res.totalTriggers || '1,400+'}`);
      if ($('qfTotalCmdsHint')) setText('qfTotalCmdsHint', `${res.totalCommands || 390}+`);
      const sel = $('cmdCategorySelect');
      if (sel) {
        const cur = sel.value || 'all';
        sel.innerHTML = `<option value="all">All Suites (${res.modules?.length || 0})</option>${(res.modules || [])
          .map((m) => `<option value="${escHtml(m.id)}">${escHtml(m.shortLabel || m.label)} (${m.commands?.length || 0})</option>`)
          .join('')}`;
        sel.value = cur;
      }
      renderCommandArmory();
      return res;
    } catch {
      return null;
    }
  }

  function jumpToDashboardTarget(viewName, targetId = null) {
    if (!state.authenticated) {
      openAuthModal();
      showToast('Sign in via !weblogin to open that configuration panel', 'info');
      return;
    }
    state.pendingScrollTarget = targetId || null;
    setView(viewName);
    if (targetId) {
      const triggerFlash = () => {
        const el = $(targetId);
        if (!el) return;
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        el.classList.remove('athena-flash-target');
        void el.offsetWidth;
        el.classList.add('athena-flash-target');
        setTimeout(() => el.classList.remove('athena-flash-target'), 2000);
      };
      setTimeout(triggerFlash, 260);
    }
  }

  function openCmdDetailModal(cmd) {
    if (!cmd) return;
    setText('cmdDetailMeta', `${(cmd.moduleLabel || cmd.category || 'COMMAND').toUpperCase()} • ${(cmd.clearanceLabel || 'PUBLIC').toUpperCase()}`);
    setText('cmdDetailTitle', `!${cmd.name}`);
    setText('cmdDetailDesc', cmd.description || 'Execute Athena Prime command.');

    const aliasesHtml = cmd.aliases?.length
      ? `<div>
          <div class="font-mono text-[10px] text-outline uppercase mb-1.5">Aliases (${cmd.aliases.length}) — click to copy</div>
          <div class="flex flex-wrap gap-1.5">${cmd.aliases.map((a) => `<button type="button" data-copy-cmd="!${escHtml(a)}" class="px-2 py-1 rounded bg-surface-container-lowest hover:bg-primary-container hover:text-on-primary border border-outline-variant/25 font-mono text-[11px] text-primary transition-colors">!${escHtml(a)}</button>`).join('')}</div>
        </div>`
      : '<div class="font-mono text-[11px] text-outline">No extra aliases registered.</div>';

    const syntaxHtml = cmd.syntaxLines?.length
      ? `<div>
          <div class="font-mono text-[10px] text-outline uppercase mb-1.5">Syntax &amp; Usage Examples</div>
          <div class="space-y-1.5">${cmd.syntaxLines.map((s) => `<div class="p-2 rounded-lg bg-surface-container-lowest border border-outline-variant/20 font-mono text-[11px] text-on-surface break-words">${escHtml(s)}</div>`).join('')}</div>
        </div>`
      : `<div>
          <div class="font-mono text-[10px] text-outline uppercase mb-1">Usage</div>
          <div class="p-2 rounded-lg bg-surface-container-lowest border border-outline-variant/20 font-mono text-[11px] text-primary">${escHtml(cmd.usage || `!${cmd.name}`)}</div>
        </div>`;

    const optsHtml = cmd.options?.length
      ? `<div>
          <div class="font-mono text-[10px] text-outline uppercase mb-1.5">Arguments / Slash Options</div>
          <div class="space-y-1">${cmd.options.map((o) => `<div class="p-2 rounded bg-surface-container-lowest border border-outline-variant/20 font-mono text-[11px] flex items-start justify-between gap-2"><div><span class="text-primary font-bold">${escHtml(o.name)}</span> <span class="text-outline">(${escHtml(o.typeLabel)})</span>${o.description ? `<div class="text-[10px] text-on-surface-variant">${escHtml(o.description)}</div>` : ''}</div><span class="px-1.5 py-0.5 rounded text-[9px] ${o.required ? 'bg-rose-500/20 text-rose-300' : 'bg-surface-container-high text-outline'}">${o.required ? 'REQ' : 'OPT'}</span></div>`).join('')}</div>
        </div>`
      : '';

    const slashBadge = cmd.hasSlash
      ? `<div class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-secondary/15 text-secondary border border-secondary/35 font-mono text-[10px] font-bold">Slash Supported: /${escHtml(cmd.name)}</div>`
      : '';

    setHTML('cmdDetailBody', `${slashBadge}${syntaxHtml}${optsHtml}${aliasesHtml}`);
    document.querySelectorAll('#cmdDetailBody [data-copy-cmd]').forEach((b) => {
      b.addEventListener('click', () => copyToClipboard(b.getAttribute('data-copy-cmd'), 'Copied alias'));
    });

    const copyBtn = $('cmdDetailCopyUsageBtn');
    if (copyBtn) copyBtn.onclick = () => copyToClipboard(cmd.usage || `!${cmd.name}`, 'Copied syntax');

    const cfgBtn = $('cmdDetailConfigBtn');
    if (cfgBtn) {
      if (cmd.configView) {
        cfgBtn.classList.remove('hidden');
        cfgBtn.textContent = `Configure ${cmd.configLabel || 'Setting'} →`;
        cfgBtn.onclick = () => {
          $('cmdDetailModal')?.classList.add('hidden');
          jumpToDashboardTarget(cmd.configView, cmd.configTargetId);
        };
      } else {
        cfgBtn.classList.add('hidden');
      }
    }

    $('cmdDetailModal')?.classList.remove('hidden');
  }

  function searchIndividualCommands(query = state.cmdSearch) {
    const commands = state.publicCommands?.commands || [];
    const q = String(query || '').trim().toLowerCase().replace(/^[!/]/, '');
    const cat = state.cmdCategory;
    const dom = state.cmdDomain;
    const clr = state.cmdClearance;
    const letter = state.cmdLetter;
    const cfgOnly = state.cmdConfigurableOnly;
    const slashOnly = state.cmdSlashOnly;

    const scored = [];
    for (const cmd of commands) {
      if (cat !== 'all' && cmd.moduleId !== cat) continue;
      if (dom !== 'all' && cmd.domain !== dom) continue;
      if (clr !== 'all' && cmd.clearanceGroup !== clr && cmd.clearance !== clr) continue;
      if (cfgOnly && !cmd.configView) continue;
      if (slashOnly && !cmd.hasSlash) continue;
      if (letter !== 'all') {
        const ch = cmd.name.charAt(0).toUpperCase();
        if (letter === 'A-D' && !/^[A-D]/.test(ch)) continue;
        if (letter === 'E-H' && !/^[E-H]/.test(ch)) continue;
        if (letter === 'I-L' && !/^[I-L]/.test(ch)) continue;
        if (letter === 'M-P' && !/^[M-P]/.test(ch)) continue;
        if (letter === 'Q-T' && !/^[Q-T]/.test(ch)) continue;
        if (letter === 'U-Z' && !/^[U-Z0-9]/.test(ch)) continue;
      }

      let score = 0;
      let matchedAlias = null;
      if (!q) {
        score = 1;
      } else {
        const nameL = cmd.name.toLowerCase();
        const exactAlias = (cmd.aliases || []).find((a) => a.toLowerCase() === q);
        const prefixAlias = (cmd.aliases || []).find((a) => a.toLowerCase().startsWith(q));
        const subAlias = (cmd.aliases || []).find((a) => a.toLowerCase().includes(q));
        if (nameL === q) score = 100;
        else if (exactAlias) { score = 95; matchedAlias = exactAlias; }
        else if (nameL.startsWith(q)) score = 80;
        else if (prefixAlias) { score = 70; matchedAlias = prefixAlias; }
        else if (nameL.includes(q)) score = 60;
        else if (subAlias) { score = 50; matchedAlias = subAlias; }
        else if ((cmd.description || '').toLowerCase().includes(q)) score = 35;
        else if ((cmd.moduleLabel || '').toLowerCase().includes(q) || (cmd.category || '').toLowerCase().includes(q)) score = 25;
        else if ((cmd.syntaxLines || []).some((s) => s.toLowerCase().includes(q))) score = 20;
        else if ((cmd.options || []).some((o) => (o.name || '').toLowerCase().includes(q) || (o.description || '').toLowerCase().includes(q))) score = 15;
      }
      if (score > 0) scored.push({ cmd, score, matchedAlias });
    }
    scored.sort((a, b) => b.score - a.score || a.cmd.name.localeCompare(b.cmd.name));
    return scored;
  }

  function renderCommandArmory() {
    const data = state.publicCommands;
    if (!data) {
      setHTML('cmdArmoryGrid', '<div class="col-span-full text-xs font-mono text-on-surface-variant p-6 text-center">Loading command directory...</div>');
      return;
    }

    const q = state.cmdSearch.trim().toLowerCase();
    const tierBadge = {
      owner: '<span class="px-2 py-0.5 rounded-full bg-rose-500/20 text-rose-300 border border-rose-500/35 font-mono text-[9px] font-bold uppercase">Owner</span>',
      admin: '<span class="px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/35 font-mono text-[9px] font-bold uppercase">Admin</span>',
      mod: '<span class="px-2 py-0.5 rounded-full bg-violet-500/20 text-violet-300 border border-violet-500/35 font-mono text-[9px] font-bold uppercase">Mod</span>',
      ai: '<span class="px-2 py-0.5 rounded-full bg-sky-500/20 text-sky-300 border border-sky-500/35 font-mono text-[9px] font-bold uppercase">AI &amp; VC</span>',
      community: '<span class="px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/35 font-mono text-[9px] font-bold uppercase">Public</span>',
    };

    if (state.cmdMode === 'configs') {
      const cfgs = (data.configCatalog || []).filter((c) => {
        if (!q) return true;
        return `${c.label} ${c.category} ${c.description} ${(c.commands || []).join(' ')} ${(c.keywords || []).join(' ')}`.toLowerCase().includes(q);
      });
      setText('cmdVisibleCount', cfgs.length);
      setText('cmdTotalCount', data.totalCommands || '—');
      if (!cfgs.length) {
        setHTML('cmdArmoryGrid', '<div class="col-span-full cmd-card cmd-accent-amber rounded-xl p-8 text-center font-mono text-xs text-on-surface-variant">No configuration panels matched that search.</div>');
        return;
      }
      const html = cfgs.map((c, idx) => `
        <div class="cmd-card ${pickAccent(idx)} rounded-xl p-5 flex flex-col justify-between gap-3">
          <div class="space-y-2.5">
            <div class="font-mono text-[10px] text-outline uppercase tracking-widest">${escHtml(c.category)}</div>
            <h3 class="text-base font-bold text-on-surface">${escHtml(c.label)}</h3>
            <p class="text-xs text-on-surface-variant leading-relaxed">${escHtml(c.description)}</p>
            <div class="flex flex-wrap gap-1.5">${(c.commands || []).map((cn) => `<button type="button" data-copy-cmd="!${escHtml(cn)}" class="px-2 py-0.5 rounded bg-surface-container-lowest border border-outline-variant/25 font-mono text-[10px] text-primary hover:bg-primary-container hover:text-on-primary transition-colors">!${escHtml(cn)}</button>`).join('')}</div>
          </div>
          <div class="pt-2 border-t border-outline-variant/15 flex items-center justify-end">
            <button type="button" data-jump-view="${escHtml(c.view)}" data-jump-target="${escHtml(c.targetId || '')}" class="px-3 py-1.5 rounded-lg bg-primary-container text-on-primary font-mono text-[10px] font-bold uppercase hover:bg-primary-fixed transition-colors">Open Config Panel →</button>
          </div>
        </div>
      `).join('');
      setHTML('cmdArmoryGrid', html);
      bindArmoryCardActions();
      return;
    }

    if (state.cmdMode === 'individual' && Array.isArray(data.commands) && data.commands.length > 0) {
      const matches = searchIndividualCommands();
      setText('cmdVisibleCount', matches.length);
      setText('cmdTotalCount', data.totalCommands || matches.length);
      if (!matches.length) {
        setHTML('cmdArmoryGrid', '<div class="col-span-full cmd-card cmd-accent-amber rounded-xl p-8 text-center font-mono text-xs text-on-surface-variant">No commands matched that search or filter. Try clearing filters or searching by alias (e.g. vcshield, qr, slogs).</div>');
        return;
      }

      const maxRender = q || state.cmdLetter !== 'all' || state.cmdDomain !== 'all' || state.cmdCategory !== 'all' || state.cmdClearance !== 'all' ? 120 : 90;
      const shown = matches.slice(0, maxRender);
      const cardsHtml = shown.map(({ cmd, matchedAlias }, idx) => {
        const accent = pickAccent(idx);
        const aliasesPreview = (cmd.aliases || []).slice(0, 4);
        const extraAliasCount = Math.max(0, (cmd.aliases || []).length - 4);
        return `
        <div class="cmd-card ${accent} rounded-xl p-4 flex flex-col justify-between gap-2.5">
          <div class="space-y-2">
            <div class="flex items-start justify-between gap-2">
              <div class="min-w-0">
                <div class="flex items-center gap-1.5 flex-wrap">
                  <button type="button" data-copy-cmd="!${escHtml(cmd.name)}" class="font-mono text-sm font-bold text-primary hover:underline text-left">!${escHtml(cmd.name)}</button>
                  ${cmd.hasSlash ? `<button type="button" data-copy-cmd="/${escHtml(cmd.name)}" class="px-1.5 py-0.5 rounded bg-secondary/15 text-secondary border border-secondary/30 font-mono text-[9px] font-bold">/slash</button>` : ''}
                  ${matchedAlias ? `<span class="px-1.5 py-0.5 rounded bg-primary-container/20 text-primary-container font-mono text-[9px] font-bold">Alias: !${escHtml(matchedAlias)}</span>` : ''}
                </div>
                <div class="font-mono text-[10px] text-outline uppercase tracking-wider truncate mt-0.5">${escHtml(cmd.moduleLabel || cmd.category)}</div>
              </div>
              <div class="shrink-0">${tierBadge[cmd.clearanceGroup] || tierBadge.community}</div>
            </div>
            <p class="text-xs text-on-surface-variant leading-relaxed line-clamp-2">${escHtml(cmd.description)}</p>
            <div class="p-2 rounded-lg bg-surface-container-lowest/90 border border-outline-variant/20 font-mono text-[11px] text-primary break-words flex items-center justify-between gap-2">
              <span class="truncate">${escHtml(cmd.usage || `!${cmd.name}`)}</span>
              <button type="button" data-copy-cmd="${escHtml(cmd.usage || `!${cmd.name}`)}" class="text-[10px] text-primary-container hover:underline shrink-0 font-bold">COPY</button>
            </div>
            ${aliasesPreview.length ? `<div class="flex flex-wrap gap-1">${aliasesPreview.map((a) => `<button type="button" data-copy-cmd="!${escHtml(a)}" class="px-1.5 py-0.5 rounded bg-surface-container text-[10px] font-mono text-on-surface-variant hover:text-primary border border-outline-variant/20">!${escHtml(a)}</button>`).join('')}${extraAliasCount > 0 ? `<button type="button" data-inspect-cmd="${escHtml(cmd.name)}" class="px-1.5 py-0.5 rounded bg-surface-container-high text-[10px] font-mono text-primary-container">+${extraAliasCount} more</button>` : ''}</div>` : ''}
          </div>
          <div class="pt-2 border-t border-outline-variant/15 flex items-center justify-between gap-2 font-mono text-[10px]">
            <button type="button" data-inspect-cmd="${escHtml(cmd.name)}" class="text-on-surface-variant hover:text-primary font-semibold uppercase">Details &amp; Args</button>
            ${cmd.configView ? `<button type="button" data-jump-view="${escHtml(cmd.configView)}" data-jump-target="${escHtml(cmd.configTargetId || '')}" class="text-primary-container hover:underline font-bold uppercase">Configure ${escHtml(cmd.configLabel || '')} →</button>` : ''}
          </div>
        </div>`;
      }).join('');

      const overflowNote = matches.length > maxRender
        ? `<div class="col-span-full p-3 rounded-xl bg-surface-container-low border border-outline-variant/25 text-center font-mono text-xs text-on-surface-variant">Showing top ${maxRender} of ${matches.length} matching commands. Use search, A–Z letter pills, or Domain filters to narrow results.</div>`
        : '';
      setHTML('cmdArmoryGrid', cardsHtml + overflowNote);
      bindArmoryCardActions();
      return;
    }

    // Grouped Modules view
    const cat = state.cmdCategory;
    const clr = state.cmdClearance;
    const filteredModules = (data.modules || [])
      .map((m, idx) => {
        const tier = inferClearance(m);
        const notes = (m.notes || []).map((n) => cleanEmojiText(n)).filter(Boolean);
        const cmds = (m.commands || [])
          .filter((c) => !String(c || '').trim().startsWith('-#'))
          .filter((c) => (!q ? true : `${c} ${m.label || ''} ${m.shortLabel || ''} ${notes.join(' ')}`.toLowerCase().includes(q)));
        return { ...m, tier, cmds, notes, idx };
      })
      .filter((m) => {
        if (cat !== 'all' && m.id !== cat) return false;
        if (clr !== 'all' && m.tier !== clr) return false;
        return m.cmds.length > 0 || (q && m.notes.some((n) => n.toLowerCase().includes(q)));
      });

    const visibleTotal = filteredModules.reduce((acc, m) => acc + m.cmds.length, 0);
    setText('cmdVisibleCount', visibleTotal);
    setText('cmdTotalCount', data.totalCommands || visibleTotal);
    if (!filteredModules.length) {
      setHTML('cmdArmoryGrid', '<div class="col-span-full cmd-card cmd-accent-amber rounded-xl p-8 text-center font-mono text-xs text-on-surface-variant">No commands matched that search or filter. Try clearing the search box.</div>');
      return;
    }

    const html = filteredModules
      .map((m) => {
        const accent = pickAccent(m.idx);
        const mappedView = m.configView || MODULE_TO_VIEW[(m.id || '').toLowerCase()] || MODULE_TO_VIEW[(m.category || '').toLowerCase()] || '';
        const pillsHtml = m.cmds
          .map((c) => {
            const cleaned = cleanEmojiText(c);
            if (!cleaned) return '';
            const cmdText = cleaned.startsWith('!') ? cleaned : `!${cleaned}`;
            const copyTarget = cmdText.split(/\s+-\s+|\s+—\s+/)[0].trim() || cmdText;
            return `<button type="button" data-copy-cmd="${escHtml(copyTarget)}" title="Tap to copy ${escHtml(copyTarget)}" class="px-2 py-1 rounded-md bg-surface-container-lowest/90 hover:bg-primary-container hover:text-on-primary border border-outline-variant/25 font-mono text-[11px] text-primary transition-colors text-left break-words">${escHtml(cmdText)}</button>`;
          })
          .filter(Boolean)
          .join('');
        const notesHtml = m.notes.length
          ? `<ul class="space-y-1 pt-2 border-t border-outline-variant/15 text-[11px] text-on-surface-variant leading-relaxed">${m.notes
              .map((note) => `<li class="flex items-start gap-1.5"><span class="text-primary shrink-0">◆</span><span>${renderDiscordText(note.replace(/^◆\s*/, ''))}</span></li>`)
              .join('')}</ul>`
          : '';
        return `
        <div class="cmd-card ${accent} rounded-xl p-5 flex flex-col justify-between gap-3" style="--i:${m.idx % 12}">
          <div class="space-y-3">
            <div class="flex items-start justify-between gap-2">
              <div class="min-w-0">
                <div class="font-mono text-[10px] text-outline uppercase tracking-widest truncate">${escHtml(cleanEmojiText(m.category || m.id))}</div>
                <h3 class="text-base font-bold text-on-surface truncate">${escHtml(cleanEmojiText(m.shortLabel || m.label))}</h3>
              </div>
              <div class="flex items-center gap-1.5 shrink-0">${tierBadge[m.tier] || ''}</div>
            </div>
            <div class="flex flex-wrap gap-1.5">${pillsHtml}</div>
            ${notesHtml}
          </div>
          <div class="pt-2 border-t border-outline-variant/15 flex items-center justify-between font-mono text-[10px]">
            <span class="text-on-surface-variant">${m.cmds.length} entries • tap to copy</span>
            ${mappedView ? `<button type="button" data-jump-view="${escHtml(mappedView)}" class="text-primary-container hover:underline font-bold uppercase">Configure →</button>` : ''}
          </div>
        </div>`;
      })
      .join('');

    setHTML('cmdArmoryGrid', html);
    bindArmoryCardActions();
  }

  function bindArmoryCardActions() {
    document.querySelectorAll('#cmdArmoryGrid [data-copy-cmd]').forEach((b) => {
      b.addEventListener('click', () => copyToClipboard(b.getAttribute('data-copy-cmd'), 'Copied command'));
    });
    document.querySelectorAll('#cmdArmoryGrid [data-inspect-cmd]').forEach((b) => {
      b.addEventListener('click', () => {
        const name = b.getAttribute('data-inspect-cmd');
        const found = (state.publicCommands?.commands || []).find((c) => c.name === name);
        if (found) openCmdDetailModal(found);
      });
    });
    document.querySelectorAll('#cmdArmoryGrid [data-jump-view]').forEach((b) => {
      b.addEventListener('click', () => {
        jumpToDashboardTarget(b.getAttribute('data-jump-view'), b.getAttribute('data-jump-target') || null);
      });
    });
  }

  function bindCommandArmoryEvents() {
    $('cmdSearchInput')?.addEventListener('input', (e) => {
      state.cmdSearch = e.target.value || '';
      renderCommandArmory();
    });
    $('cmdCategorySelect')?.addEventListener('change', (e) => {
      state.cmdCategory = e.target.value || 'all';
      renderCommandArmory();
    });
    $('cmdDomainSelect')?.addEventListener('change', (e) => {
      state.cmdDomain = e.target.value || 'all';
      renderCommandArmory();
    });
    $('cmdFilterConfigurable')?.addEventListener('change', (e) => {
      state.cmdConfigurableOnly = Boolean(e.target.checked);
      renderCommandArmory();
    });
    $('cmdFilterSlashOnly')?.addEventListener('change', (e) => {
      state.cmdSlashOnly = Boolean(e.target.checked);
      renderCommandArmory();
    });
    $('cmdResetFiltersBtn')?.addEventListener('click', () => {
      state.cmdSearch = '';
      state.cmdCategory = 'all';
      state.cmdDomain = 'all';
      state.cmdClearance = 'all';
      state.cmdLetter = 'all';
      state.cmdConfigurableOnly = false;
      state.cmdSlashOnly = false;
      setVal('cmdSearchInput', '');
      setVal('cmdCategorySelect', 'all');
      setVal('cmdDomainSelect', 'all');
      setChecked('cmdFilterConfigurable', false);
      setChecked('cmdFilterSlashOnly', false);
      document.querySelectorAll('#cmdClearanceFilters [data-clearance]').forEach((b) => {
        const on = b.getAttribute('data-clearance') === 'all';
        b.classList.toggle('bg-primary-container', on);
        b.classList.toggle('text-on-primary', on);
        b.classList.toggle('bg-surface-container-high', !on);
      });
      document.querySelectorAll('#cmdLetterFilters [data-letter]').forEach((b) => {
        const on = b.getAttribute('data-letter') === 'all';
        b.classList.toggle('bg-primary-container', on);
        b.classList.toggle('text-on-primary', on);
        b.classList.toggle('bg-surface-container-high', !on);
      });
      renderCommandArmory();
    });
    document.querySelectorAll('#cmdViewModeBtns [data-cmd-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.cmdMode = btn.getAttribute('data-cmd-mode') || 'individual';
        document.querySelectorAll('#cmdViewModeBtns [data-cmd-mode]').forEach((b) => {
          const on = b === btn;
          b.classList.toggle('bg-primary-container', on);
          b.classList.toggle('text-on-primary', on);
          b.classList.toggle('text-on-surface-variant', !on);
        });
        renderCommandArmory();
      });
    });
    document.querySelectorAll('#cmdLetterFilters [data-letter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.cmdLetter = btn.getAttribute('data-letter') || 'all';
        document.querySelectorAll('#cmdLetterFilters [data-letter]').forEach((b) => {
          const on = b === btn;
          b.classList.toggle('bg-primary-container', on);
          b.classList.toggle('text-on-primary', on);
          b.classList.toggle('bg-surface-container-high', !on);
        });
        renderCommandArmory();
      });
    });
    document.querySelectorAll('#cmdClearanceFilters [data-clearance]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.cmdClearance = btn.getAttribute('data-clearance') || 'all';
        document.querySelectorAll('#cmdClearanceFilters [data-clearance]').forEach((b) => {
          const on = b === btn;
          b.classList.toggle('bg-primary-container', on);
          b.classList.toggle('text-on-primary', on);
          b.classList.toggle('bg-surface-container-high', !on);
        });
        renderCommandArmory();
      });
    });

    $('closeCmdDetailBtn')?.addEventListener('click', () => $('cmdDetailModal')?.classList.add('hidden'));
    $('cmdDetailModal')?.addEventListener('click', (e) => {
      if (e.target === $('cmdDetailModal')) $('cmdDetailModal')?.classList.add('hidden');
    });
  }

  // --------------------------------------------------------------------------
  // NAVIGATION & VIEW ROUTER
  // --------------------------------------------------------------------------
  const ALL_VIEWS = [
    'showcase', 'commands', 'owner',
    'overview', 'access', 'sectrack', 'controls', 'incidents',
    'general', 'servermanager', 'jtc', 'triggers',
    'tickets', 'welcome', 'serverlogs', 'msgdeletelog', 'autorole', 'verify',
    'counting', 'leveling', 'reactionroles', 'ccmds', 'serverstats',
    'autoreact', 'media', 'quarantine', 'persona', 'morning', 'automations', 'docs',
  ];

  const SETTINGS_VIEWS = new Set([
    'general', 'servermanager', 'jtc', 'triggers',
    'tickets', 'welcome', 'serverlogs', 'msgdeletelog', 'autorole', 'verify',
    'counting', 'leveling', 'reactionroles', 'ccmds', 'serverstats',
    'autoreact', 'media', 'quarantine', 'persona', 'morning', 'automations',
  ]);

  const VIEW_META = {
    showcase:      { label: 'Showcase & Auth',       short: 'Home',       glyph: 'Α', group: 'platform' },
    commands:      { label: 'Command Armory',        short: 'Commands',   glyph: 'Α', group: 'platform' },
    owner:         { label: 'Owner Sovereign Vault', short: 'Vault',      glyph: 'Κ', group: 'owner' },
    overview:      { label: 'Overview & 2FA Gate',   short: 'Overview',   glyph: 'Σ', group: 'enforcement' },
    access:        { label: 'Whitelists & Access',   short: 'Access',     glyph: 'Σ', group: 'enforcement' },
    sectrack:      { label: 'Live Telemetry',        short: '!sectrack',  glyph: 'Σ', group: 'enforcement' },
    controls:      { label: 'AutoMod & Traps',       short: 'AutoMod',    glyph: 'Σ', group: 'enforcement' },
    incidents:     { label: 'Incident Inspector',    short: 'Incidents',  glyph: 'Σ', group: 'enforcement' },
    general:       { label: 'General & Bot Config',  short: 'General',    glyph: 'Ω', group: 'server' },
    servermanager: { label: 'Server Manager',        short: '!smgr',      glyph: 'Ω', group: 'server' },
    jtc:           { label: 'Voice & Join-to-Create',short: 'Voice/JTC',  glyph: 'Ω', group: 'server' },
    triggers:      { label: 'Auto Triggers',         short: 'Triggers',   glyph: 'Ω', group: 'server' },
    welcome:       { label: 'Welcome & Leave',       short: 'Welcome',    glyph: 'Φ', group: 'community' },
    serverlogs:    { label: 'Server Logs',           short: 'Logs',       glyph: 'Φ', group: 'community' },
    msgdeletelog:  { label: 'Message Delete Log',    short: 'Del Logs',   glyph: 'Φ', group: 'community' },
    tickets:       { label: 'Ticket Setup',          short: 'Tickets',    glyph: 'Φ', group: 'community' },
    autorole:      { label: 'Auto Role & Vanity',    short: 'AutoRole',   glyph: 'Φ', group: 'community' },
    verify:        { label: 'Verification Gate',     short: 'Verify',     glyph: 'Φ', group: 'community' },
    quarantine:    { label: 'Quarantine Setup',      short: 'Quarantine', glyph: 'Φ', group: 'community' },
    counting:      { label: 'Counting Channel',      short: 'Counting',   glyph: 'Φ', group: 'community' },
    leveling:      { label: 'XP & Leveling',         short: 'Leveling',   glyph: 'Φ', group: 'community' },
    reactionroles: { label: 'Reaction Roles',        short: 'ReactRoles', glyph: 'Φ', group: 'community' },
    ccmds:         { label: 'Custom Commands',       short: 'CustomCmds', glyph: 'Φ', group: 'community' },
    serverstats:   { label: 'Server Stats',          short: 'Stats',      glyph: 'Φ', group: 'community' },
    autoreact:     { label: 'Auto React',            short: 'AutoReact',  glyph: 'Φ', group: 'community' },
    media:         { label: 'Media Downloader',      short: 'Media DL',   glyph: 'Φ', group: 'community' },
    persona:       { label: 'AI & Medical Hub',      short: 'AI/Med',     glyph: 'Φ', group: 'community' },
    morning:       { label: 'Morning Dispatch',      short: 'Morning',    glyph: 'Φ', group: 'community' },
    automations:   { label: 'Stickies & Feeds',      short: 'Feeds',      glyph: 'Φ', group: 'community' },
    docs:          { label: 'Sync Matrix & Docs',    short: 'Sync Docs',  glyph: 'Δ', group: 'archives' },
  };

  function getCollapsedNavGroups() {
    try {
      const parsed = JSON.parse(localStorage.getItem('athena_nav_collapsed') || '[]');
      return new Set(Array.isArray(parsed) ? parsed : []);
    } catch { return new Set(); }
  }

  function saveCollapsedNavGroups(set) {
    try { localStorage.setItem('athena_nav_collapsed', JSON.stringify([...set])); } catch { /* ignore */ }
  }

  function applyCollapsedNavGroups() {
    const collapsed = getCollapsedNavGroups();
    document.querySelectorAll('.nav-group-wrap[data-nav-group]').forEach((wrap) => {
      const key = wrap.getAttribute('data-nav-group');
      const isCol = collapsed.has(key);
      wrap.classList.toggle('is-collapsed', isCol);
      const toggle = wrap.querySelector('[data-nav-group-toggle]');
      if (toggle) toggle.setAttribute('aria-expanded', isCol ? 'false' : 'true');
    });
  }

  function expandNavGroup(groupKey) {
    if (!groupKey) return;
    const collapsed = getCollapsedNavGroups();
    if (collapsed.delete(groupKey)) saveCollapsedNavGroups(collapsed);
    const wrap = document.querySelector(`.nav-group-wrap[data-nav-group="${groupKey}"]`);
    if (wrap) {
      wrap.classList.remove('is-collapsed');
      const toggle = wrap.querySelector('[data-nav-group-toggle]');
      if (toggle) toggle.setAttribute('aria-expanded', 'true');
    }
  }

  function recordRecentView(viewName) {
    if (!state.authenticated || !viewName || viewName === 'showcase' || viewName === 'owner') return;
    if (!VIEW_META[viewName]) return;
    try {
      let recents = JSON.parse(localStorage.getItem('athena_recent_views') || '[]');
      if (!Array.isArray(recents)) recents = [];
      recents = [viewName, ...recents.filter((v) => v !== viewName && VIEW_META[v])].slice(0, 3);
      localStorage.setItem('athena_recent_views', JSON.stringify(recents));
      renderRecentViewsBar(recents);
    } catch { /* ignore */ }
  }

  function renderRecentViewsBar(recentsInput = null) {
    const bar = $('sidebarRecentBar');
    const chipsEl = $('sidebarRecentChips');
    if (!bar || !chipsEl) return;
    if (!state.authenticated) {
      bar.classList.add('hidden');
      return;
    }
    let recents = recentsInput;
    if (!recents) {
      try {
        recents = JSON.parse(localStorage.getItem('athena_recent_views') || '[]');
        if (!Array.isArray(recents)) recents = [];
      } catch { recents = []; }
    }
    const valid = recents.filter((v) => VIEW_META[v] && v !== 'showcase' && v !== 'owner').slice(0, 3);
    if (!valid.length) {
      bar.classList.add('hidden');
      return;
    }
    bar.classList.remove('hidden');
    chipsEl.innerHTML = valid
      .map((v) => {
        const meta = VIEW_META[v];
        const active = state.activeView === v;
        return `<button type="button" data-recent-nav="${escHtml(v)}" class="recent-chip ${active ? 'border-primary-container/60 text-primary bg-primary-container/15' : ''}">${escHtml(meta.short)}</button>`;
      })
      .join('');
    chipsEl.querySelectorAll('[data-recent-nav]').forEach((btn) => {
      btn.addEventListener('click', () => setView(btn.getAttribute('data-recent-nav')));
    });
  }

  function setView(viewName, skipUrl = false) {
    let target = ALL_VIEWS.includes(viewName) ? viewName : 'showcase';
    const isPublic = target === 'showcase' || target === 'commands' || target === 'owner';
    if (!state.authenticated && !isPublic) target = 'showcase';
    state.activeView = target;

    const meta = VIEW_META[target] || { label: target, short: target, glyph: 'Α', group: 'platform' };
    setText('hdrChamberGlyph', meta.glyph);
    setText('hdrChamberTitle', meta.label);
    $('hdrBackOverviewBtn')?.classList.toggle('hidden', !state.authenticated || target === 'overview' || target === 'showcase');
    if (meta.group) expandNavGroup(meta.group);
    recordRecentView(target);

    ALL_VIEWS.forEach((v) => {
      const sec = $(`view-${v}`);
      if (!sec) return;
      sec.classList.toggle('hidden', v !== target);
      if (v === target) {
        sec.classList.remove('view-enter');
        void sec.offsetWidth;
        sec.classList.add('view-enter');
      }
    });

    document.querySelectorAll('[data-nav]').forEach((el) => {
      const on = el.getAttribute('data-nav') === target;
      el.classList.toggle('nav-active', on);
      el.classList.toggle('text-primary-container', on);
      if (el.classList.contains('mob-nav-btn')) {
        el.classList.toggle('mob-active', on);
      }
    });

    clearInterval(state.sectrackTimer);
    if (target === 'sectrack' && state.authenticated && state.currentGuildId) {
      state.sectrackTimer = setInterval(() => {
        if (!document.hidden && !state.sectrackPaused && state.activeView === 'sectrack' && state.currentGuildId) {
          loadGuildState({ lite: true, silent: true });
        }
      }, 5000);
    }

    if (!skipUrl) {
      const nextUrl = target === 'showcase' ? '/' : `/${target}`;
      try { window.history.replaceState({}, '', nextUrl); } catch { /* ignore */ }
    }

    closeMobileDrawer();
    try { window.scrollTo({ top: 0, behavior: 'instant' }); } catch { window.scrollTo(0, 0); }

    if (target === 'commands') loadPublicCommands(false);
    else if (target === 'owner') loadOwnerVault();
    else if (state.authenticated && state.currentGuildId && SETTINGS_VIEWS.has(target)) {
      loadSettingsPanel(target);
    }
  }

  // --------------------------------------------------------------------------
  // CHANNELS & ROLES HYBRID DROPDOWNS
  // --------------------------------------------------------------------------
  async function loadGuildChannels(guildId, force = false) {
    if (!guildId) return [];
    if (!force && state.guildChannels.length) return state.guildChannels;
    try {
      const res = await api(`/api/guilds/${guildId}/channels${force ? '?refresh=1' : ''}`);
      state.guildChannels = res.channels || [];
    } catch { /* fallback if offline */ }
    return state.guildChannels;
  }

  async function loadGuildRoles(guildId, force = false) {
    if (!guildId) return [];
    if (!force && state.guildRoles.length) return state.guildRoles;
    try {
      const res = await api(`/api/guilds/${guildId}/roles${force ? '?refresh=1' : ''}`);
      state.guildRoles = res.roles || [];
    } catch {
      if (!state.guildRoles.length && state.guildData?.access?.availableRoles) {
        state.guildRoles = state.guildData.access.availableRoles;
      }
    }
    return state.guildRoles;
  }

  function populateChannelSelect(selectId, selectedVal, types = [0, 5], emptyLabel = '— Select channel —', pairedInputId = null) {
    const sel = $(selectId);
    const val = cleanId(selectedVal);
    if (pairedInputId) setVal(pairedInputId, val);
    else if ($(`${selectId}Id`)) setVal(`${selectId}Id`, val);

    if (!sel) return;
    const filtered = (state.guildChannels || [])
      .filter((c) => !types || types.includes(c.type))
      .sort((a, b) => (a.position ?? 0) - (b.position ?? 0));

    const typePrefix = (t) => (t === 4 ? 'CAT: ' : t === 2 || t === 13 ? '🔊 ' : t === 5 ? '📢 ' : '#');
    let html = `<option value="">${escHtml(emptyLabel)}</option>`;
    filtered.forEach((c) => {
      html += `<option value="${escHtml(c.id)}">${escHtml(typePrefix(c.type) + c.name)}</option>`;
    });
    if (val && !filtered.some((c) => c.id === val)) {
      html += `<option value="${escHtml(val)}">ID: ${escHtml(val)}</option>`;
    }
    sel.innerHTML = html;
    sel.value = val || '';
  }

  function populateRoleSelect(selectId, selectedVal = '', emptyLabel = '— Select role —', pairedInputId = null) {
    const sel = $(selectId);
    const val = cleanId(selectedVal);
    if (pairedInputId) setVal(pairedInputId, val);
    else if ($(`${selectId}Id`)) setVal(`${selectId}Id`, val);

    if (!sel) return;
    const roles = [...(state.guildRoles || [])].sort((a, b) => (b.position ?? 0) - (a.position ?? 0));
    let html = `<option value="">${escHtml(emptyLabel)}</option>`;
    roles.forEach((r) => {
      html += `<option value="${escHtml(r.id)}">@${escHtml(r.name)}</option>`;
    });
    if (val && !roles.some((r) => r.id === val)) {
      html += `<option value="${escHtml(val)}">Role ID: ${escHtml(val)}</option>`;
    }
    sel.innerHTML = html;
    sel.value = val || '';
  }

  function bindHybridPair(selId, inpId) {
    const sel = $(selId);
    const inp = $(inpId);
    if (!sel || !inp || sel.dataset.hybridBound) return;
    sel.dataset.hybridBound = '1';
    sel.addEventListener('change', () => { inp.value = sel.value || ''; });
    inp.addEventListener('input', () => {
      const cleaned = cleanId(inp.value);
      const match = [...sel.options].find((o) => o.value === cleaned);
      sel.value = match ? cleaned : '';
    });
  }

  function bindAllHybridPairs() {
    [
      ['genAiChannel', 'genAiChannelId'],
      ['genSecurityLogChannel', 'genSecurityLogChannelId'],
      ['genStarboardChannel', 'genStarboardChannelId'],
      ['genSuggestionChannel', 'genSuggestionChannelId'],
      ['genInviteChannel', 'genInviteChannelId'],
      ['genRateChannel', 'genRateChannelId'],
      ['genQuoteChannel', 'genQuoteChannelId'],
      ['genStatsChannel', 'genStatsChannelId'],
      ['genHomeVc', 'genHomeVcId'],
      ['genAuthAdminRole', 'genAuthAdminRoleId'],
      ['genAuthModRole', 'genAuthModRoleId'],
      ['genAuthStaffRole', 'genAuthStaffRoleId'],
      ['genIgnoreChan', 'genIgnoreChanId'],
      ['genIgnoreCat', 'genIgnoreCatId'],
      ['jtcHomeVc', 'jtcHomeVcId'],
      ['jtcLobbyChannel', 'jtcLobbyChannelId'],
      ['jtcSecondaryLobbyChannel', 'jtcSecondaryLobbyChannelId'],
      ['jtcCategory', 'jtcCategoryId'],
      ['jtcPanelChannel', 'jtcPanelChannelId'],
      ['jtcVoiceRole', 'jtcVoiceRoleId'],
      ['jtcBumpRole', 'jtcBumpRoleId'],
      ['jtcCamModeVc', 'jtcCamModeVcId'],
      ['autoStickyChannel', 'autoStickyChannelId'],
      ['tkCategory', 'tkCategoryId'],
      ['tkPanelChannel', 'tkPanelChannelId'],
      ['tkLogChannel', 'tkLogChannelId'],
      ['tkStaffRole', 'tkStaffRoleId'],
      ['tkCloseRole', 'tkCloseRoleId'],
      ['wlWelcomeChannel', 'wlWelcomeChannelId'],
      ['wlLeaveChannel', 'wlLeaveChannelId'],
      ['slDefaultChannel', 'slDefaultChannelId'],
      ['slCategory', 'slCategoryId'],
      ['mdlChannel', 'mdlChannelId'],
      ['arHumanRole', 'arHumanRoleId'],
      ['arBotRole', 'arBotRoleId'],
      ['arVanityRole', 'arVanityRoleId'],
      ['vrRole', 'vrRoleId'],
      ['vrChannel', 'vrChannelId'],
      ['ctChannel', 'ctChannelId'],
      ['lvAnnounceChannel', 'lvAnnounceChannelId'],
      ['lvCmdChannel', 'lvCmdChannelId'],
      ['lvRewardRole', 'lvRewardRoleId'],
      ['lvMultRole', 'lvMultRoleId'],
      ['rrChannel', 'rrChannelId'],
      ['rrEntryRole', 'rrEntryRoleId'],
      ['arctChannel', 'arctChannelId'],
      ['mdChannel', 'mdChannelId'],
      ['qtRole', 'qtRoleId'],
      ['qtCategory', 'qtCategoryId'],
      ['qtChannel', 'qtChannelId'],
      ['qtVcChannel', 'qtVcChannelId'],
      ['mnChannel', 'mnChannelId'],
      ['mnPingRole', 'mnPingRoleId'],
    ].forEach(([s, i]) => bindHybridPair(s, i));
  }

  function channelLabel(id) {
    const cid = cleanId(id);
    if (!cid) return 'Unset';
    const found = (state.guildChannels || []).find((c) => c.id === cid);
    return found ? `#${found.name}` : cid;
  }

  function roleLabel(id) {
    const rid = cleanId(id);
    if (!rid) return 'Unknown Role';
    const found = (state.guildRoles || []).find((r) => r.id === rid);
    return found ? `@${found.name}` : rid;
  }

  // --------------------------------------------------------------------------
  // PUBLIC SHOWCASE TELEMETRY (GET /api/public/overview)
  // --------------------------------------------------------------------------
  async function loadPublicShowcase() {
    try {
      const data = await api('/api/public/overview');
      const tls = data.tls || {};
      const ver = data.version || 'v4.1';
      const tlsCap = tls.poolCapacity || 16;
      const h2Cap = tls.h2Capacity || 8;
      const totalStrikes = (tls.strikesServed ?? 0) + (tls.h2StrikesServed ?? 0);

      if (data.botAvatar) {
        const img = $('sidebarBotAvatar');
        if (img) {
          img.src = data.botAvatar;
          img.style.display = 'block';
        }
        $('sidebarBotAvatarFallback')?.style.setProperty('display', 'none');
      }

      setText('pubShieldCount', `${data.shieldCount || 34} Shields`);
      setText('pubTlsSockets', `${tls.totalSockets ?? 0}/${tlsCap} TLS • ${tls.h2Sessions ?? 0}/${h2Cap} H2`);
      setText('hdrTlsText', `TLS ${tls.warmIdleSockets ?? 0}/${tlsCap} • H2 ${tls.h2Sessions ?? 0}/${h2Cap}`);
      setText('pubGuildsCount', `${data.guildsCount ?? '—'} Guilds`);
      setText('pubPing', data.wsPingMs != null ? `${data.wsPingMs}ms` : '—ms');
      setText('pubStrikes', totalStrikes);
      setText('pubSecuredGuilds', data.securedGuildsCount ?? 0);
      setText('pubVersionPill', ver);
      setText('hdrPingText', data.wsPingMs != null ? `${data.wsPingMs}ms` : '—ms');
      setText('hdrVersionText', ver);
      setHTML(
        'sidebarLatency',
        `<span class="w-1.5 h-1.5 rounded-full bg-secondary"></span><span>${data.wsPingMs != null ? `${data.wsPingMs}ms` : '—ms'}</span>`
      );

      const list = (data.changelog || []).slice(0, 3);
      if (list.length) {
        setHTML(
          'pubChangelogList',
          list
            .map(
              (c, i) => `
            <div class="cmd-card ${pickAccent(i)} p-3 rounded-lg space-y-1">
              <div class="flex items-center justify-between">
                <span class="text-primary font-bold">${escHtml(c.version || '')}</span>
                <span class="text-[10px] text-outline">${escHtml(c.date || '')}</span>
              </div>
              <div class="text-on-surface font-medium">${escHtml(cleanEmojiText(c.headline || c.summary || ''))}</div>
            </div>`
            )
            .join('')
        );
      }
    } catch { /* ignore when bot warming */ }
  }

  // --------------------------------------------------------------------------
  // AUTHENTICATION (GET /api/me, POST /api/auth/exchange, POST /api/auth/logout)
  // --------------------------------------------------------------------------
  function openAuthModal() { $('authModal')?.classList.remove('hidden'); }
  function closeAuthModal() { $('authModal')?.classList.add('hidden'); }

  function applyAuthUi() {
    const loggedIn = Boolean(state.authenticated && state.user);
    const isBotOwner = Boolean(loggedIn && state.user?.isBotOwner);
    $('dashNavGroup')?.classList.toggle('hidden', !loggedIn);
    $('ownerNavGroup')?.classList.toggle('hidden', !isBotOwner);
    $('sidebarGuildBox')?.classList.toggle('hidden', !loggedIn);
    $('sidebarGuestCard')?.classList.toggle('hidden', loggedIn);
    $('sidebarUserCard')?.classList.toggle('hidden', !loggedIn);
    $('hdrRefreshBtn')?.classList.toggle('hidden', !loggedIn);
    $('hdrDisarmBtn')?.classList.toggle('hidden', !loggedIn);
    $('hdrLoginBtn')?.classList.toggle('hidden', loggedIn);
    $('hdrProfileBtn')?.classList.toggle('hidden', !loggedIn);
    $('mobileBrandTitle')?.classList.toggle('hidden', loggedIn);
    $('mobileGuildSelect')?.classList.toggle('hidden', !loggedIn);
    setText('heroOpenAuthText', loggedIn ? 'Open Security Dashboard' : 'Login via !weblogin & Open Dashboard');

    document.querySelectorAll('.mob-nav-btn[data-nav="overview"], .mob-nav-btn[data-nav="access"], .mob-nav-btn[data-nav="sectrack"]').forEach((b) => {
      b.classList.toggle('hidden', !loggedIn);
    });

    if (loggedIn) {
      setText('sidebarUserName', state.user.displayName || state.user.username || 'Operator');
      setText('sidebarUserRole', isBotOwner ? 'Bot Owner' : 'Authorized Admin');
      if (state.user.avatarUrl) {
        if ($('sidebarUserAvatar')) $('sidebarUserAvatar').src = state.user.avatarUrl;
        if ($('hdrAvatarImg')) $('hdrAvatarImg').src = state.user.avatarUrl;
      }
      renderGuildSelects();
    }
  }

  function renderGuildSelects() {
    const guilds = state.guilds || [];
    const opts = guilds.map((g) => `<option value="${escHtml(g.id)}">${escHtml(g.name)}</option>`).join('');
    ['guildSwitcherSelect', 'mobileGuildSelect'].forEach((id) => {
      const sel = $(id);
      if (!sel) return;
      sel.innerHTML = opts || '<option value="">No authorized servers</option>';
      if (state.currentGuildId) sel.value = state.currentGuildId;
    });
  }

  async function initSession() {
    const pathView = window.location.pathname.replace(/^\/+|\/+$/g, '').toLowerCase();
    const resolvePublicRoute = () => {
      if (pathView === 'commands') return 'commands';
      if (pathView === 'owner') return 'owner';
      return 'showcase';
    };

    try {
      if (window.location.hash === '#auth-expired') {
        $('authExpiredNotice')?.classList.remove('hidden');
        openAuthModal();
      }
      const searchParams = new URLSearchParams(window.location.search || '');
      const hashRaw = window.location.hash || '';
      const hashQueryIdx = hashRaw.indexOf('?');
      const hashParams = hashQueryIdx >= 0 ? new URLSearchParams(hashRaw.slice(hashQueryIdx + 1)) : null;
      const explicitGuildId = cleanId(searchParams.get('guild') || hashParams?.get('guild') || '');

      const me = await api('/api/me');
      if (me.ok && me.user) {
        state.authenticated = true;
        state.user = me.user;
        state.guilds = me.guilds || [];
        const savedGuild = (() => {
          try { return localStorage.getItem('athena_last_guild'); } catch { return null; }
        })();
        state.currentGuildId =
          (explicitGuildId && state.guilds.some((g) => g.id === explicitGuildId) && explicitGuildId) ||
          (savedGuild && state.guilds.some((g) => g.id === savedGuild) && savedGuild) ||
          me.defaultGuildId ||
          state.guilds[0]?.id ||
          null;
        applyAuthUi();
        if (state.currentGuildId) {
          await switchGuild(state.currentGuildId);
        }
        const targetView = pathView && ALL_VIEWS.includes(pathView) ? pathView : 'overview';
        setView(targetView, !explicitGuildId);
      } else {
        state.authenticated = false;
        applyAuthUi();
        setView(resolvePublicRoute(), true);
      }
    } catch {
      state.authenticated = false;
      applyAuthUi();
      setView(resolvePublicRoute(), true);
    }
  }

  async function switchGuild(guildId, opts = {}) {
    if (!guildId) return;
    const forceChannels = Boolean(opts.forceRefresh);
    state.currentGuildId = guildId;
    if (forceChannels || opts.clearCache !== false) {
      state.guildChannels = [];
      state.guildRoles = [];
    }
    try { localStorage.setItem('athena_last_guild', guildId); } catch { /* ignore */ }
    renderGuildSelects();
    // Parallelize full state + channels + roles fetch (~2-3x faster guild switching)
    await Promise.all([
      loadGuildState({ force: true }),
      loadGuildChannels(guildId, forceChannels),
      loadGuildRoles(guildId, forceChannels),
    ]);
    if (SETTINGS_VIEWS.has(state.activeView)) {
      await loadSettingsPanel(state.activeView);
    }
  }

  // --------------------------------------------------------------------------
  // GUILD SECURITY & TELEMETRY STATE (GET /api/guilds/:guildId/state)
  // --------------------------------------------------------------------------
  async function loadGuildState(opts = {}) {
    const gid = state.currentGuildId;
    if (!gid) return;
    const isLite = Boolean(opts.lite);
    const seq = ++state.guildStateSeq;
    try { state.guildStateAbort?.abort?.(); } catch { /* ignore */ }
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    state.guildStateAbort = controller;

    try {
      const url = `/api/guilds/${gid}/state${isLite ? '?lite=1' : ''}`;
      const d = await api(url, controller ? { signal: controller.signal } : {});
      if (seq !== state.guildStateSeq || gid !== state.currentGuildId) return;
      state.lastSyncAt = Date.now();
      if (isLite && state.guildData && state.guildData.guild?.id === gid) {
        state.guildData = {
          ...state.guildData,
          guild: { ...state.guildData.guild, ...d.guild },
          security: { ...state.guildData.security, ...d.security },
          telemetry: { ...state.guildData.telemetry, ...d.telemetry },
        };
      } else {
        state.guildData = d;
      }
      if (!isLite && d.access?.availableRoles?.length && !state.guildRoles.length) {
        state.guildRoles = d.access.availableRoles;
      }
      renderGuildData({ lite: isLite });
    } catch (e) {
      if (e?.name === 'AbortError' || seq !== state.guildStateSeq) return;
      if (!opts.silent) showToast(e.message, 'error');
    }
  }

  function renderGuildData(opts = {}) {
    const d = state.guildData;
    if (!d) return;
    const isLite = Boolean(opts.lite);
    const g = d.guild || {};
    const sec = d.security || {};
    const tel = d.telemetry || {};
    const tls = tel.tls || {};
    const shields = sec.shields || [];
    const tlsCap = tls.poolCapacity || 16;
    const h2Cap = tls.h2Capacity || 8;
    const syncTimeStr = state.lastSyncAt ? new Date(state.lastSyncAt).toLocaleTimeString() : '—';

    setText('sidebarMemberCount', `${(g.memberCount || 0).toLocaleString()} members`);
    setText('hdrPingText', `${tel.wsPingMs ?? 0}ms`);
    setText('hdrTlsText', `TLS ${tls.warmIdleSockets ?? 0}/${tlsCap} • H2 ${tls.h2Sessions ?? 0}/${h2Cap}`);
    setText('stLastSync', syncTimeStr);
    setHTML(
      'sidebarLatency',
      `<span class="w-1.5 h-1.5 rounded-full ${sec.underAttack ? 'bg-error' : 'bg-secondary'}"></span><span>${tel.wsPingMs ?? 0}ms</span>`
    );
    setText('ovArmedBig', `${sec.armedCount ?? 0} / ${sec.totalModules ?? 34} ACTIVE`);
    setText('ovStatusBadge', sec.underAttack ? 'UNDER ATTACK' : sec.isSecured ? 'PERIMETER ARMED' : 'DISARMED');
    setText('ovStatusSub', sec.isSecured ? 'Single-Hit Killshot active — H2 + 12ms Raw TLS hedge across 34 shields (safe onboarding, no-ban timeout).' : 'Click ARM ALL 34 SHIELDS to protect channels, roles, and members.');
    setText('ovHierarchyStatus', g.hierarchy?.meetsTop3 ? 'TOP-3 OK' : `POS ${g.hierarchy?.botPos ?? 0}/${g.hierarchy?.maxPos ?? 0}`);
    setText('ov2faPill', sec.twoFactorVerified ? `2FA (${sec.twoFactorEmailMasked || 'LOCKED'})` : 'NO 2FA BOUND');

    setText('ovWsPing', tel.wsPingMs ?? 0);
    setText('ovSocketsInline', `${tls.warmIdleSockets ?? 0}/${tlsCap} TLS • ${tls.h2Sessions ?? 0}/${h2Cap} H2 Warm`);
    setText('ovIncidentCount', (d.incidents || []).length);
    setText('ovIntegrity', `${sec.integrity ?? 100}%`);
    setText('ovInfraStats', `${d.controls?.backups?.channelsTracked ?? g.channelCount ?? 0}ch / ${d.controls?.backups?.rolesTracked ?? g.roleCount ?? 0}r`);
    setText('ovGridBadge', `${sec.armedCount ?? 0}/${sec.totalModules ?? 34} ACTIVE`);
    setText('hdrShieldLabel', sec.isSecured ? `${sec.armedCount}/${sec.totalModules} ARMED` : 'DISARMED');

    if ($('ovArmBtn')) {
      $('ovArmBtn').disabled = false;
      setHTML('ovArmBtn', `<span class="material-symbols-outlined text-[16px]">sync</span><span>${sec.isSecured ? 'RE-SYNC 34 SHIELDS' : 'ARM ALL 34 SHIELDS'}</span>`);
    }

    renderSectrackView(g, tel);
    if (!isLite) {
      renderQuickHub(d);
      renderShieldsMatrixGrid(shields);
      renderAccessView(d.access || {});
      renderControlsView(d.controls || {});
      renderIncidentsView(d.incidents || [], d.quarantined || []);
      renderSyncChannelsGrid(d.syncSummary || {});
      renderRecentViewsBar();
    }
  }

  function renderQuickHub(d) {
    const sync = d?.syncSummary || {};
    const access = d?.access || {};
    const ctl = d?.controls || {};
    const wlTotal = Object.keys(access.whitelist?.users || {}).length + Object.keys(access.whitelist?.roles || {}).length;
    const extraCount = (access.extraOwners || []).length;
    const amArmed = Object.values(ctl.automod || {}).filter((v) => v === true).length;
    const hpArmed = Boolean(ctl.honeypot?.armed);

    const cards = [
      {
        view: 'controls',
        icon: 'tune',
        color: 'text-amber-400',
        title: 'AutoMod & Honeypot',
        sub: hpArmed ? `Trap armed • ${amArmed} filters on` : `${amArmed} filters active`,
        badge: hpArmed ? 'ARMED' : amArmed ? 'ACTIVE' : 'OFF',
        badgeCls: hpArmed || amArmed ? 'bg-secondary/15 text-secondary' : 'bg-surface-container-highest text-outline',
      },
      {
        view: 'access',
        icon: 'admin_panel_settings',
        color: 'text-emerald-400',
        title: 'Whitelists & Owners',
        sub: `${wlTotal} whitelisted • ${extraCount} extra owner${extraCount === 1 ? '' : 's'}`,
        badge: wlTotal || extraCount ? `${wlTotal + extraCount} BOUND` : 'EMPTY',
        badgeCls: wlTotal || extraCount ? 'bg-emerald-500/15 text-emerald-300' : 'bg-surface-container-highest text-outline',
      },
      {
        view: 'welcome',
        icon: 'waving_hand',
        color: 'text-pink-400',
        title: 'Welcome & Leave',
        sub: sync.welcome?.channel?.name ? `#${sync.welcome.channel.name}` : 'Configure greeting cards & DMs',
        badge: sync.welcome?.enabled ? 'SET' : 'UNSET',
        badgeCls: sync.welcome?.enabled ? 'bg-secondary/15 text-secondary' : 'bg-surface-container-highest text-outline',
      },
      {
        view: 'serverlogs',
        icon: 'manage_history',
        color: 'text-sky-400',
        title: 'Server & Voice Logs',
        sub: sync.voiceLog?.channel?.name ? `Voice: #${sync.voiceLog.channel.name}` : (sync.serverLogs?.channel?.name ? `#${sync.serverLogs.channel.name}` : 'Route audit, voice & leave logs'),
        badge: sync.serverLogs?.enabled || sync.voiceLog?.enabled ? 'LIVE' : 'UNSET',
        badgeCls: sync.serverLogs?.enabled || sync.voiceLog?.enabled ? 'bg-sky-500/15 text-sky-300' : 'bg-surface-container-highest text-outline',
      },
      {
        view: 'jtc',
        icon: 'headset_mic',
        color: 'text-cyan-400',
        title: 'Voice, Home VC & JTC',
        sub: sync.homeVc?.channel?.name ? `Home: ${sync.homeVc.channel.name}` : '24/7 VC, shields & JTC hubs',
        badge: sync.homeVc?.enabled ? '24/7' : 'SETUP',
        badgeCls: sync.homeVc?.enabled ? 'bg-primary-container/15 text-primary-container' : 'bg-surface-container-highest text-outline',
      },
      {
        view: 'servermanager',
        icon: 'domain',
        color: 'text-violet-400',
        title: 'Server Manager (!smgr)',
        sub: 'Name, icon, banner, games & privacy',
        badge: 'OPEN',
        badgeCls: 'bg-violet-500/15 text-violet-300',
      },
    ];

    setHTML(
      'ovQuickHub',
      cards
        .map(
          (c) => `
        <button type="button" data-qh-view="${escHtml(c.view)}" class="quick-hub-card group">
          <div class="flex items-start justify-between gap-2">
            <div class="flex items-center gap-2.5 min-w-0">
              <div class="w-8 h-8 rounded-lg bg-surface-container-lowest/90 border border-outline-variant/25 flex items-center justify-center shrink-0">
                <span class="material-symbols-outlined text-[18px] ${c.color}">${escHtml(c.icon)}</span>
              </div>
              <div class="min-w-0">
                <div class="font-semibold text-xs text-primary truncate">${escHtml(c.title)}</div>
                <div class="font-mono text-[10px] text-on-surface-variant truncate">${escHtml(c.sub)}</div>
              </div>
            </div>
            <span class="px-1.5 py-0.5 rounded font-mono text-[9px] font-bold uppercase shrink-0 ${c.badgeCls}">${escHtml(c.badge)}</span>
          </div>
          <div class="flex items-center justify-end gap-1 font-mono text-[10px] text-outline group-hover:text-primary-container">
            <span>Open panel</span>
            <span class="material-symbols-outlined text-[13px] qh-arrow">arrow_forward</span>
          </div>
        </button>`
        )
        .join('')
    );

    document.querySelectorAll('#ovQuickHub [data-qh-view]').forEach((btn) => {
      btn.addEventListener('click', () => setView(btn.getAttribute('data-qh-view')));
    });
  }

  function renderShieldsMatrixGrid(shields) {
    if (!shields.length) {
      setHTML('shieldsMatrixGrid', '<div class="col-span-full p-6 text-center font-mono text-xs text-on-surface-variant">No shield data loaded.</div>');
      return;
    }

    const armedCount = shields.filter((s) => s.enabled).length;
    const offCount = shields.length - armedCount;
    const catCounts = {
      all: shields.length,
      authority: shields.filter((s) => s.category === 'authority').length,
      channels: shields.filter((s) => s.category === 'channels').length,
      eviction: shields.filter((s) => s.category === 'eviction').length,
      vectors: shields.filter((s) => s.category === 'vectors').length,
      armed: armedCount,
      off: offCount,
    };
    const catLabels = {
      all: 'ALL',
      authority: 'AUTHORITY',
      channels: 'CHANNELS',
      eviction: 'EVICTION',
      vectors: 'VECTORS',
      armed: 'ARMED',
      off: 'OFF',
    };
    document.querySelectorAll('.shield-filter-btn').forEach((btn) => {
      const cat = btn.dataset.cat || 'all';
      const active = state.shieldFilter === cat;
      btn.textContent = `${catLabels[cat] || cat.toUpperCase()} (${catCounts[cat] ?? 0})`;
      btn.classList.toggle('bg-surface-container-high', active);
      btn.classList.toggle('text-primary', active);
      btn.classList.toggle('font-bold', active);
      btn.classList.toggle('text-outline', !active);
    });

    const q = (state.shieldSearch || '').trim().toLowerCase();
    const filtered = shields.filter((s) => {
      if (state.shieldFilter === 'armed' && !s.enabled) return false;
      if (state.shieldFilter === 'off' && s.enabled) return false;
      if (!['all', 'armed', 'off'].includes(state.shieldFilter) && s.category !== state.shieldFilter) return false;
      if (!q) return true;
      return `${s.label || ''} ${s.key || ''} ${s.code || ''} ${s.desc || ''} ${s.category || ''}`.toLowerCase().includes(q);
    });

    if (!filtered.length) {
      setHTML('shieldsMatrixGrid', '<div class="col-span-full cmd-card cmd-accent-amber rounded-xl p-6 text-center font-mono text-xs text-on-surface-variant">No shield modules match that filter/search.</div>');
      return;
    }

    const masterArmed = Boolean(state.guildData?.security?.isSecured);
    setHTML(
      'shieldsMatrixGrid',
      filtered
        .map((s, idx) => {
          const on = Boolean(s.enabled);
          const accent = on ? pickAccent(idx) : 'cmd-accent-crimson';
          return `
          <div class="cmd-card ${accent} rounded-xl p-4 flex items-start justify-between gap-3 ${masterArmed ? '' : 'opacity-80'}" style="--i:${idx % 12}">
            <div class="min-w-0 space-y-1">
              <div class="flex items-center gap-2">
                <span class="w-2 h-2 rounded-full ${on ? 'bg-secondary shadow-[0_0_8px_rgb(var(--rgb-secondary))]' : 'bg-error'}"></span>
                <span class="font-mono text-xs font-bold text-on-surface truncate">${escHtml(s.label || s.key)}</span>
              </div>
              <div class="font-mono text-[9px] text-outline uppercase tracking-wider">${escHtml(s.code || s.category || '')}</div>
              <p class="text-[11px] text-on-surface-variant line-clamp-2">${escHtml(s.desc || '')}</p>
            </div>
            <label class="relative inline-flex items-center cursor-pointer shrink-0" title="${masterArmed ? `Toggle ${escHtml(s.label || s.key)}` : 'Arm Master Security first'}">
              <input type="checkbox" class="sr-only peer shield-mod-cb" data-module-key="${escHtml(s.key)}" ${on ? 'checked' : ''} />
              <div class="w-9 h-5 bg-surface-highest rounded-full peer peer-checked:bg-primary-container transition-colors"></div>
              <div class="absolute left-0.5 top-0.5 w-4 h-4 bg-on-surface-variant rounded-full transition-transform peer-checked:translate-x-4"></div>
            </label>
          </div>`;
        })
        .join('')
    );

    document.querySelectorAll('.shield-mod-cb').forEach((cb) => {
      cb.addEventListener('change', async () => {
        if (!state.guildData?.security?.isSecured) {
          cb.checked = !cb.checked;
          showToast('Arm Master Security first using ARM ALL 34 SHIELDS.', 'info');
          return;
        }
        const moduleKey = cb.dataset.moduleKey;
        cb.disabled = true;
        try {
          await api(`/api/guilds/${state.currentGuildId}/modules/toggle`, {
            method: 'POST',
            body: { moduleKey, enabled: cb.checked },
          });
          showToast(`${moduleKey} ${cb.checked ? 'armed' : 'disabled'}`, 'success');
          await loadGuildState();
        } catch (e) {
          cb.checked = !cb.checked;
          showToast(e.message, 'error');
        } finally {
          cb.disabled = false;
        }
      });
    });
  }

  // --- VIEW: ACCESS & WHITELISTS ---
  function renderAccessView(access) {
    const wlUsers = access.whitelists?.users || [];
    const wlRoles = access.whitelists?.roles || [];
    const allCombined = [
      ...wlUsers.map((u, i) => ({ ...u, _kind: 'users', _idx: i })),
      ...wlRoles.map((r, i) => ({ ...r, _kind: 'roles', _idx: i + wlUsers.length })),
    ];
    const combined = state.wlFilter === 'all' ? allCombined : allCombined.filter((x) => x._kind === state.wlFilter);

    setHTML(
      'whitelistContainer',
      combined.length
        ? combined
            .map(
              (item) => `
          <div class="cmd-card ${pickAccent(item._idx)} rounded-xl p-3.5 flex items-center justify-between gap-2">
            <div class="min-w-0">
              <div class="font-mono text-xs font-bold text-on-surface truncate">${item._kind === 'roles' ? '@' : ''}${escHtml(item.displayName || item.name || item.username || item.id)}</div>
              <div class="font-mono text-[10px] text-outline truncate">${item._kind.toUpperCase()} • ${escHtml(item.id)} • Scope: ${escHtml((item.modules || ['all']).join(','))} • Limit: ${item.triggerLimit || '∞'}</div>
            </div>
            <button type="button" data-rm-wl="${escHtml(item.id)}" data-rm-type="${escHtml(item._kind)}" class="px-2.5 py-1 rounded bg-error-container text-on-error-container font-mono text-[10px] font-bold uppercase hover:bg-error hover:text-on-error shrink-0">Remove</button>
          </div>`
            )
            .join('')
        : '<div class="p-4 text-xs font-mono text-on-surface-variant text-center">No whitelisted users or roles yet.</div>'
    );

    document.querySelectorAll('[data-rm-wl]').forEach((b) => {
      b.addEventListener('click', async () => {
        try {
          await api(`/api/guilds/${state.currentGuildId}/whitelist/remove`, {
            method: 'POST',
            body: { type: b.dataset.rmType, targetId: b.dataset.rmWl },
          });
          showToast('Whitelist removed', 'success');
          await loadGuildState();
        } catch (e) { showToast(e.message, 'error'); }
      });
    });

    const eos = access.extraOwners || [];
    setHTML(
      'extraOwnersList',
      eos.length
        ? eos
            .map(
              (o, i) => `
          <div class="cmd-card ${pickAccent(i)} rounded-lg p-3 flex items-center justify-between gap-2">
            <div class="font-mono text-xs text-on-surface truncate">${escHtml(o.displayName || o.username || o.id)} <span class="text-outline">(${escHtml(o.id)})</span></div>
            <button type="button" data-rm-eo="${escHtml(o.id)}" class="px-2 py-1 rounded bg-error-container text-on-error-container font-mono text-[10px] font-bold uppercase">Revoke</button>
          </div>`
            )
            .join('')
        : '<div class="text-xs font-mono text-on-surface-variant">No extra owners added.</div>'
    );
    document.querySelectorAll('[data-rm-eo]').forEach((b) => {
      b.addEventListener('click', async () => {
        try {
          await api(`/api/guilds/${state.currentGuildId}/extra-owners/remove`, { method: 'POST', body: { userId: b.dataset.rmEo } });
          showToast('Extra Owner revoked', 'success');
          await loadGuildState();
        } catch (e) { showToast(e.message, 'error'); }
      });
    });

    const bots = access.botWhitelist || [];
    setHTML(
      'botWhitelistContainer',
      bots.length
        ? bots
            .map(
              (bot, i) => `
          <div class="cmd-card ${pickAccent(i)} rounded-lg p-3 flex items-center justify-between gap-2">
            <div class="font-mono text-xs text-on-surface truncate">${escHtml(bot.displayName || bot.username || bot.id)} <span class="text-outline">(${escHtml(bot.id)})</span></div>
            <button type="button" data-rm-bot="${escHtml(bot.id)}" class="px-2 py-1 rounded bg-error-container text-on-error-container font-mono text-[10px] font-bold uppercase">Remove</button>
          </div>`
            )
            .join('')
        : '<div class="text-xs font-mono text-on-surface-variant">No whitelisted bots yet.</div>'
    );
    document.querySelectorAll('[data-rm-bot]').forEach((b) => {
      b.addEventListener('click', async () => {
        try {
          await api(`/api/guilds/${state.currentGuildId}/bot-whitelist/remove`, { method: 'POST', body: { botId: b.dataset.rmBot } });
          showToast('Bot removed from whitelist', 'success');
          await loadGuildState();
        } catch (e) { showToast(e.message, 'error'); }
      });
    });
  }

  // --- VIEW: SECTRACK TELEMETRY ---
  function renderSectrackView(guild, tel) {
    const tls = tel.tls || {};
    const track = tel.track || {};
    const antiStrip = tel.antiStrip || {};
    const tlsCap = tls.poolCapacity || 16;
    const h2Cap = tls.h2Capacity || 8;
    const tlsTotal = tls.totalSockets ?? 0;
    const tlsWarm = tls.warmIdleSockets ?? 0;
    const h2Active = tls.h2Sessions ?? 0;
    const buckets = Array.isArray(tls.sampleBuckets)
      ? tls.sampleBuckets
      : (Array.isArray(tls.buckets) ? tls.buckets : Object.entries(tls.rateLimits || {}).map(([routeKey, info]) => ({ routeKey, ...(info || {}) })));
    const trackedBuckets = tls.trackedBuckets ?? buckets.length;
    const liveRecords = tel.liveRecords || [];

    setText('stShard', `#${guild.shardId ?? 0}`);
    setText('stTarget', tls.target || tls.host || 'discord.com:443');
    setText('stResolvedIp', tls.cachedIpv4 || tls.resolvedIp || 'Resolving...');
    setText('stRateHits', tls.rateLimitHits ?? 0);
    setText('stBucketsCount', trackedBuckets);
    setText('stH2Strikes', tls.h2StrikesServed ?? 0);
    setText('stStrikes', tls.strikesServed ?? 0);
    setText('stWarmCount', `${tlsWarm}/${tlsCap}`);
    setText('stH2Count', `${h2Active}/${h2Cap}`);
    setText('stAuxCount', tls.auxRequestsServed ?? 0);
    if (state.lastSyncAt) setText('stLastSync', new Date(state.lastSyncAt).toLocaleTimeString());

    const meshSlots = [];
    for (let i = 0; i < h2Cap; i++) {
      const ready = i < h2Active;
      meshSlots.push(`
        <div class="cmd-card ${ready ? 'cmd-accent-cyan' : 'cmd-accent-amber'} rounded-lg p-2 text-center font-mono">
          <div class="text-[9px] text-outline">H2 #${i + 1}</div>
          <div class="text-[11px] font-bold ${ready ? 'text-primary-container' : 'text-outline'} mt-0.5">${ready ? 'READY' : 'IDLE'}</div>
        </div>`);
    }
    for (let i = 0; i < tlsCap; i++) {
      const warm = i < tlsWarm;
      const connected = i < tlsTotal;
      meshSlots.push(`
        <div class="cmd-card ${warm ? pickAccent(i) : connected ? 'cmd-accent-amber' : 'cmd-accent-crimson'} rounded-lg p-2 text-center font-mono">
          <div class="text-[9px] text-outline">TLS #${i + 1}</div>
          <div class="text-[11px] font-bold ${warm ? 'text-secondary' : connected ? 'text-amber-300' : 'text-error'} mt-0.5">${warm ? 'WARM' : connected ? 'BUSY' : 'COLD'}</div>
        </div>`);
    }
    setHTML('tlsMeshGrid', meshSlots.join(''));

    const globalRlNote = tls.globalRateLimited
      ? `Global RL: ${Math.ceil((tls.globalRateLimitRemainingMs || 0) / 1000)}s`
      : `Heartbeat ${Math.round((tls.heartbeatMs || 10000) / 1000)}s`;
    const cards = [
      { accent: 'cmd-accent-cyan', title: 'Audit Tracked Actors', value: track.trackedActors ?? track.activeActors ?? 0, sub: `Last purge: ${track.lastCleanup ? new Date(track.lastCleanup).toLocaleTimeString() : 'Active'}` },
      { accent: 'cmd-accent-violet', title: 'Anti-Strip Shield', value: `${antiStrip.protectedRoles ?? 0} tracked`, sub: `Restorations: ${antiStrip.restoredCount ?? 0}` },
      { accent: 'cmd-accent-emerald', title: 'Engine & Lane Health', value: `${Math.floor((tel.uptimeSec || 0) / 60)}m`, sub: `Ping ${tel.wsPingMs ?? 0}ms • ${globalRlNote}` },
    ];
    setHTML(
      'sectrackSubsystems',
      cards
        .map(
          (c) => `
        <div class="cmd-card ${c.accent} rounded-xl p-4 space-y-1">
          <div class="font-mono text-[10px] text-outline uppercase">${escHtml(c.title)}</div>
          <div class="text-lg font-bold text-on-surface font-mono">${escHtml(c.value)}</div>
          <div class="text-xs text-on-surface-variant">${escHtml(c.sub)}</div>
        </div>`
        )
        .join('')
    );

    setHTML(
      'liveRecordsFeed',
      liveRecords.length
        ? liveRecords
            .map(
              (r, i) => `
          <div class="cmd-card ${pickAccent(i)} p-2.5 rounded-lg space-y-0.5">
            <div class="text-primary font-bold">${escHtml(cleanEmojiText(r.eventType || r.type || r.action || 'EVENT'))}</div>
            <div class="text-on-surface-variant break-words">${renderDiscordText(r.verdict || r.message || r.summary || JSON.stringify(r))}</div>
          </div>`
            )
            .join('')
        : '<div class="text-on-surface-variant p-2">Stream standby — zero threat triggers yet.</div>'
    );

    setHTML(
      'rateBucketList',
      buckets.length
        ? buckets
            .slice(0, 8)
            .map(
              (b) => `
          <div class="p-2 rounded bg-surface-container flex justify-between gap-2">
            <span class="truncate text-on-surface">${escHtml(b.routeKey || b.route || b.bucket || 'REST')}</span>
            <span class="text-secondary shrink-0">${b.remaining ?? '—'} left${b.resetInMs != null ? ` · ${(b.resetInMs / 1000).toFixed(1)}s` : ''}</span>
          </div>`
            )
            .join('')
        : '<div class="text-on-surface-variant">All REST rate-limit buckets clear.</div>'
    );
  }

  // --- VIEW: CONTROLS & BACKUPS ---
  const AUTOMOD_TOGGLE_DEFS = [
    ['antiInviteEnabled', 'Anti-Discord Invites', 'cmd-accent-crimson'],
    ['antiLinkEnabled', 'Anti-External Links', 'cmd-accent-amber'],
    ['antiSpamEnabled', 'Anti-Message Spam', 'cmd-accent-cyan'],
    ['antiSpamMentionEnabled', 'Anti-Mass Mentions', 'cmd-accent-violet'],
    ['antiFloodEnabled', 'Anti-Text Flood', 'cmd-accent-sky'],
    ['wordFilterEnabled', 'Blacklisted Word Filter', 'cmd-accent-pink'],
    ['bigFontsEnabled', 'Big Fonts / Full Caps', 'cmd-accent-emerald'],
    ['hiddenUrlEnabled', 'Hidden URL Filter', 'cmd-accent-crimson'],
    ['fileCheckEnabled', 'Dangerous File Check', 'cmd-accent-amber'],
    ['selfbotDetectionEnabled', 'Selfbot Rich Embed Guard', 'cmd-accent-cyan'],
    ['aiToxicityEnabled', 'AI Toxicity Shield', 'cmd-accent-violet'],
  ];

  function renderControlsView(controls) {
    const am = controls.automod || {};
    setHTML(
      'automodTogglesList',
      AUTOMOD_TOGGLE_DEFS.map(([key, label, accent]) => {
        const on = Boolean(am[key]);
        return `
        <div class="cmd-card ${accent} rounded-xl p-3 flex items-center justify-between gap-2">
          <span class="font-mono text-xs text-on-surface font-semibold">${escHtml(label)}</span>
          <label class="relative inline-flex items-center cursor-pointer">
            <input type="checkbox" class="sr-only peer automod-toggle-cb" data-am-key="${escHtml(key)}" ${on ? 'checked' : ''} />
            <div class="w-9 h-5 bg-surface-highest rounded-full peer peer-checked:bg-primary-container transition-colors"></div>
            <div class="absolute left-0.5 top-0.5 w-4 h-4 bg-on-surface-variant rounded-full transition-transform peer-checked:translate-x-4"></div>
          </label>
        </div>`;
      }).join('')
    );

    document.querySelectorAll('.automod-toggle-cb').forEach((cb) => {
      cb.addEventListener('change', async () => {
        try {
          await api(`/api/guilds/${state.currentGuildId}/automod`, {
            method: 'POST',
            body: { toggles: { [cb.dataset.amKey]: cb.checked } },
          });
          showToast(`${cb.dataset.amKey} updated`, 'success');
          if (state.guildData?.controls?.automod) {
            state.guildData.controls.automod[cb.dataset.amKey] = cb.checked;
          }
        } catch (e) {
          cb.checked = !cb.checked;
          showToast(e.message, 'error');
        }
      });
    });

    const words = am.blacklistWords || [];
    setHTML(
      'blacklistWordsChips',
      words.length
        ? words
            .map(
              (w) => `
          <span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-rose-500/20 text-rose-300 border border-rose-500/35 font-mono text-xs">
            <span>${escHtml(w)}</span>
            <button type="button" data-bl-rm="${escHtml(w)}" class="hover:text-error font-bold">×</button>
          </span>`
            )
            .join('')
        : '<span class="text-xs font-mono text-on-surface-variant">No blacklisted phrases added.</span>'
    );
    document.querySelectorAll('[data-bl-rm]').forEach((b) => {
      b.addEventListener('click', async () => {
        try {
          await api(`/api/guilds/${state.currentGuildId}/automod`, {
            method: 'POST',
            body: { action: 'remove_word', word: b.dataset.blRm },
          });
          showToast('Phrase removed', 'success');
          await loadGuildState();
        } catch (e) { showToast(e.message, 'error'); }
      });
    });

    const hp = controls.honeypot || {};
    setText('hpStatusPill', hp.armed ? 'ARMED CANARY' : 'STANDBY');
    setVal('hpPunishmentSelect', hp.punishment || 'ban');
    setVal('defHpTimeoutMin', hp.timeoutMinutes ?? 15);
    setHTML(
      'hpDetailsGrid',
      [
        ['Channel', hp.channelName ? `#${hp.channelName}` : 'Not deployed'],
        ['Trap Role', hp.roleName ? `@${hp.roleName}` : 'None'],
        ['Triggers', hp.triggersCount ?? 0],
      ]
        .map(
          ([k, v]) => `
        <div class="p-2.5 rounded-lg bg-surface-container-lowest border border-outline-variant/20">
          <div class="text-[10px] text-outline uppercase">${escHtml(k)}</div>
          <div class="text-on-surface font-semibold truncate">${escHtml(v)}</div>
        </div>`
        )
        .join('')
    );

    // Allowed Links, GhostPing & Bypass Roles
    setChecked('ctlAntiGhostPingToggle', am.antiGhostPing);
    setChecked('ctlAllowAllLinksToggle', am.allowAllLinks);
    setChecked('ctlAllowAllInvitesToggle', am.allowInvitesGlobally);
    populateRoleSelect('ctlLinkBypassRoleSelect', '', '— Add Link Bypass Role —');
    populateRoleSelect('ctlInviteBypassRoleSelect', '', '— Add Invite Bypass Role —');

    const domains = am.allowedLinks || [];
    setHTML(
      'allowedLinksChips',
      domains.length
        ? domains
            .map(
              (dom) => `
          <span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/35 font-mono text-xs">
            <span>${escHtml(dom)}</span>
            <button type="button" data-dom-rm="${escHtml(dom)}" class="hover:text-error font-bold">×</button>
          </span>`
            )
            .join('')
        : '<span class="text-xs font-mono text-on-surface-variant">No whitelisted domains (all links blocked when Anti-Link is ON).</span>'
    );
    document.querySelectorAll('[data-dom-rm]').forEach((b) => {
      b.addEventListener('click', async () => {
        try {
          await api(`/api/guilds/${state.currentGuildId}/automod`, {
            method: 'POST',
            body: { action: 'remove_allowed_link', domain: b.dataset.domRm },
          });
          showToast('Allowed domain removed', 'info');
          await loadGuildState();
        } catch (e) { showToast(e.message, 'error'); }
      });
    });

    const drawBypassChips = (elId, list, fieldName) => {
      renderChipArray(elId, list || [], roleLabel, 'bg-primary-container/15 text-primary border border-primary-container/30', async (rid) => {
        try {
          await api(`/api/guilds/${state.currentGuildId}/automod`, {
            method: 'POST',
            body: { action: 'bypass_role', field: fieldName, op: 'remove', roleId: rid },
          });
          showToast('Bypass role removed', 'info');
          await loadGuildState();
        } catch (e) { showToast(e.message, 'error'); }
      });
    };
    drawBypassChips('ctlLinkBypassChips', am.linkBypassRoles, 'linkBypassRoles');
    drawBypassChips('ctlInviteBypassChips', am.inviteBypassRoles, 'inviteBypassRoles');

    setVal('ctlMaxWarningsInput', am.maxWarnings ?? 3);
    populateChannelSelect('ctlLinkAllowedChannelSelect', am.linkAllowedChannel || '', [0, 5], '— None —');
    populateChannelSelect('ctlInviteAllowedChannelSelect', am.inviteAllowedChannel || '', [0, 5], '— None —');

    const bpEntries = Object.entries(am.automodBypasses || {}).filter(([, arr]) => Array.isArray(arr) && arr.length > 0);
    setHTML(
      'ctlGranularBypassList',
      bpEntries.length
        ? bpEntries
            .map(([rid, filters]) => {
              const summary = filters.includes('all') || filters.length >= 10 ? 'All Automod Filters' : filters.join(', ');
              return `
                <div class="w-full p-2 rounded-lg bg-surface-container-lowest border border-outline-variant/20 flex items-center justify-between gap-2">
                  <div class="min-w-0">
                    <span class="font-bold text-primary-container">${escHtml(roleLabel(rid))}</span>
                    <span class="text-on-surface-variant ml-1.5">${escHtml(summary)}</span>
                  </div>
                  <button type="button" data-gp-clear="${escHtml(rid)}" class="px-2 py-0.5 rounded bg-error-container text-on-error-container text-[10px] font-bold uppercase shrink-0">Clear</button>
                </div>`;
            })
            .join('')
        : '<span class="text-xs text-outline">No granular per-filter bypasses configured (!automod).</span>'
    );
    document.querySelectorAll('[data-gp-clear]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          await api(`/api/guilds/${state.currentGuildId}/automod`, {
            method: 'POST',
            body: { action: 'granular_bypass', roleId: btn.dataset.gpClear, filters: [] },
          });
          showToast('Granular role bypass cleared', 'info');
          await loadGuildState();
        } catch (err) { showToast(err.message, 'error'); }
      });
    });

    // Defense Posture (Raid Auto-Shield, Anomaly Guard, Dual-Key, ModMode)
    const def = controls.defense || {};
    setChecked('defRaidAutoShield', def.raidAutoShield);
    setVal('defRaidJoinThreshold', def.raidJoinThreshold ?? 8);
    setVal('defRaidJoinWindowSec', def.raidJoinWindowSec ?? 5);
    setChecked('defRaidModeManual', def.raidMode);

    const anom = def.anomalyDetection || {};
    setChecked('defAnomalyEnabled', anom.enabled !== false);
    setVal('defAnomalyThreshold', anom.threshold ?? 4);
    setVal('defAnomalyWindow', anom.windowSeconds ?? 15);
    setVal('defAnomalyAction', anom.action || 'softlock');

    const dk = def.dualKey || {};
    setChecked('defDualKeyEnabled', dk.enabled);
    setVal('defDualKeyCommands', Array.isArray(dk.protectedCommands) ? dk.protectedCommands.join(', ') : 'unbanall, emergency, wipeemojis, lockdown, nuke');

    const mm = def.modMode || {};
    const mmPill = $('defModModePill');
    if (mmPill) {
      if (mm.active && mm.expiresAt) {
        const remMins = Math.max(1, Math.ceil((mm.expiresAt - Date.now()) / 60000));
        mmPill.textContent = `MODMODE ACTIVE (${remMins}m LEFT)`;
        mmPill.className = 'font-mono text-[10px] px-2.5 py-1 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/40';
      } else {
        mmPill.textContent = 'MODMODE STANDBY';
        mmPill.className = 'font-mono text-[10px] px-2.5 py-1 rounded-full bg-surface-container-high text-on-surface-variant';
      }
    }

    const tdRules = controls.tagdrag?.rules || [];
    setHTML(
      'tagDragRulesList',
      tdRules.length
        ? tdRules
            .map(
              (r, i) => `
          <div class="cmd-card ${pickAccent(i)} rounded-lg p-3 flex items-center justify-between gap-2 font-mono text-xs">
            <span class="truncate">Tag <b>[${escHtml(r.tag || r.identityGuildId)}]</b> • ${r.intervalSec || 2}s</span>
            <div class="flex gap-1.5 shrink-0">
              <button type="button" data-td-toggle="${escHtml(r.tag || r.identityGuildId)}" class="px-2 py-1 rounded bg-surface-container text-primary text-[10px] uppercase">${r.enabled === false ? 'Resume' : 'Pause'}</button>
              <button type="button" data-td-rm="${escHtml(r.tag || r.identityGuildId)}" class="px-2 py-1 rounded bg-error-container text-on-error-container text-[10px] uppercase">Del</button>
            </div>
          </div>`
            )
            .join('')
        : '<div class="text-xs font-mono text-on-surface-variant">No VC Tag Drag rules configured.</div>'
    );
    document.querySelectorAll('[data-td-toggle]').forEach((b) => {
      b.addEventListener('click', async () => {
        try {
          await api(`/api/guilds/${state.currentGuildId}/tagdrag`, { method: 'POST', body: { action: 'toggle', query: b.dataset.tdToggle } });
          await loadGuildState();
        } catch (e) { showToast(e.message, 'error'); }
      });
    });
    document.querySelectorAll('[data-td-rm]').forEach((b) => {
      b.addEventListener('click', async () => {
        try {
          await api(`/api/guilds/${state.currentGuildId}/tagdrag`, { method: 'POST', body: { action: 'remove', query: b.dataset.tdRm } });
          showToast('Rule deleted', 'info');
          await loadGuildState();
        } catch (e) { showToast(e.message, 'error'); }
      });
    });

    const bk = controls.backups || {};
    setHTML(
      'snapshotStatsMosaic',
      [
        ['Channels Tracked', bk.channelsTracked ?? 0, 'cmd-accent-cyan'],
        ['Roles Tracked', bk.rolesTracked ?? 0, 'cmd-accent-violet'],
        ['Overwrites', bk.overridesTracked ?? 0, 'cmd-accent-emerald'],
        ['Rolling Snaps', bk.rollingSnapshotsCount ?? 0, 'cmd-accent-amber'],
      ]
        .map(
          ([k, v, acc]) => `
        <div class="cmd-card ${acc} p-2.5 rounded-lg font-mono">
          <div class="text-[10px] text-outline uppercase">${escHtml(k)}</div>
          <div class="text-sm font-bold text-primary">${escHtml(v)}</div>
        </div>`
        )
        .join('')
    );

    const snaps = bk.snapshots || [];
    setHTML(
      'snapshotsHistoryList',
      snaps.length
        ? snaps
            .map(
              (s, i) => `
          <div class="cmd-card ${pickAccent(i)} p-3 rounded-lg flex items-center justify-between gap-2 font-mono text-xs">
            <div class="min-w-0">
              <div class="font-bold text-on-surface truncate">${escHtml(s.label || s.id)}</div>
              <div class="text-[10px] text-outline">${escHtml(s.timestamp ? new Date(s.timestamp).toLocaleString() : '')} • ${s.channelsCount ?? 0}ch/${s.rolesCount ?? 0}r</div>
            </div>
            <button type="button" data-restore-snap="${escHtml(s.id)}" class="px-2.5 py-1 rounded bg-amber-500/20 text-amber-300 border border-amber-500/35 text-[10px] font-bold uppercase shrink-0">Restore</button>
          </div>`
            )
            .join('')
        : '<div class="text-xs font-mono text-on-surface-variant p-2">No Time-Machine snapshots sealed yet.</div>'
    );
    document.querySelectorAll('[data-restore-snap]').forEach((b) => {
      b.addEventListener('click', async () => {
        if (!window.confirm('Restore missing channels and roles from this snapshot?')) return;
        try {
          await api(`/api/guilds/${state.currentGuildId}/snapshots/restore`, {
            method: 'POST',
            body: { snapshotId: b.dataset.restoreSnap },
          });
          showToast('Snapshot restored!', 'success');
          await loadGuildState();
        } catch (e) { showToast(e.message, 'error'); }
      });
    });
  }

  // --- VIEW: INCIDENTS & ACTIVE QUARANTINE ---
  function renderIncidentsView(incidents, quarantined) {
    setHTML(
      'incidentsList',
      incidents.length
        ? incidents
            .map(
              (inc, i) => `
          <div class="cmd-card ${pickAccent(i)} rounded-xl p-4 space-y-1 cursor-pointer inc-card" data-inc-idx="${i}">
            <div class="flex items-center justify-between gap-2">
              <span class="font-mono text-xs font-bold text-error">${escHtml(cleanEmojiText(inc.type || inc.module || 'SECURITY EVENT'))}</span>
              <span class="font-mono text-[10px] text-outline">${escHtml(inc.timestamp ? new Date(inc.timestamp).toLocaleString() : '')}</span>
            </div>
            <div class="text-xs text-on-surface">${renderDiscordText(inc.reason || inc.message || inc.detail || 'Mitigation executed')}</div>
          </div>`
            )
            .join('')
        : '<div class="p-6 text-center font-mono text-xs text-on-surface-variant">Zero forensic incidents logged.</div>'
    );
    document.querySelectorAll('.inc-card').forEach((card) => {
      card.addEventListener('click', () => {
        const inc = incidents[Number(card.dataset.incIdx)];
        if (inc) setHTML('incidentDeepDiveBox', `<pre class="whitespace-pre-wrap break-all text-[11px] bg-surface-container-lowest p-3 rounded-lg">${escHtml(JSON.stringify(inc, null, 2))}</pre>`);
      });
    });

    setHTML(
      'quarantinesList',
      quarantined.length
        ? quarantined
            .map(
              (q, i) => `
          <div class="cmd-card ${pickAccent(i)} p-3 rounded-lg flex items-center justify-between gap-2">
            <div class="font-mono text-xs text-on-surface truncate">${escHtml(q.displayName || q.username || q.userId)}</div>
            <button type="button" data-q-release="${escHtml(q.userId)}" class="px-2.5 py-1 rounded bg-emerald-500/20 text-emerald-300 font-mono text-[10px] font-bold uppercase shrink-0">Release</button>
          </div>`
            )
            .join('')
        : '<div class="text-xs font-mono text-on-surface-variant">No members currently isolated in Quarantine.</div>'
    );
    document.querySelectorAll('[data-q-release]').forEach((b) => {
      b.addEventListener('click', async () => {
        try {
          await api(`/api/guilds/${state.currentGuildId}/quarantine/release`, {
            method: 'POST',
            body: { userId: b.dataset.qRelease },
          });
          showToast('Member released from quarantine!', 'success');
          await loadGuildState();
        } catch (e) { showToast(e.message, 'error'); }
      });
    });
  }

  // --- VIEW: DOCS SYNC GRID ---
  const SYNC_KEY_TO_VIEW = {
    welcome: 'welcome',
    leave: 'welcome',
    serverLogs: 'serverlogs',
    voiceLog: 'serverlogs',
    leaveLog: 'serverlogs',
    inviteLog: 'serverlogs',
    deleteLog: 'msgdeletelog',
    securityLog: 'overview',
    dashboardChannel: 'overview',
    rate: 'general',
    quote: 'general',
    counting: 'counting',
    homeVc: 'jtc',
  };

  function renderSyncChannelsGrid(syncSummary) {
    const entries = Object.entries(syncSummary || {});
    setHTML(
      'syncChannelsGrid',
      entries.length
        ? entries
            .map(([k, v], i) => {
              const ch = v?.channel;
              const val = ch?.id ? `#${ch.name}` : 'Unset';
              const targetView = SYNC_KEY_TO_VIEW[k] || 'general';
              const label = k.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase());
              return `
              <button type="button" data-sync-view="${escHtml(targetView)}" class="cmd-card sync-link-card ${pickAccent(i)} p-3 rounded-lg flex items-center justify-between gap-2 text-left w-full">
                <span class="text-on-surface-variant text-[11px] font-semibold truncate">${escHtml(label)}</span>
                <span class="flex items-center gap-1 min-w-0">
                  <span class="${ch?.id ? 'text-secondary font-bold' : 'text-outline'} truncate">${escHtml(val)}</span>
                  <span class="material-symbols-outlined text-[13px] text-outline shrink-0">arrow_forward</span>
                </span>
              </button>`;
            })
            .join('')
        : '<div class="col-span-full text-xs text-outline">Synchronize guild state to inspect channel parity.</div>'
    );
    document.querySelectorAll('#syncChannelsGrid [data-sync-view]').forEach((btn) => {
      btn.addEventListener('click', () => setView(btn.getAttribute('data-sync-view')));
    });
  }

  // --------------------------------------------------------------------------
  // SETTINGS PANELS LOADER & RENDERERS
  // --------------------------------------------------------------------------
  async function loadSettingsPanel(panel) {
    const gid = state.currentGuildId;
    if (!gid) return;
    if (!state.guildChannels.length || !state.guildRoles.length) {
      await Promise.all([loadGuildChannels(gid, true), loadGuildRoles(gid, true)]);
    }

    try {
      const d = await api(`/api/guilds/${gid}/settings/${panel}`);
      switch (panel) {
        case 'general': renderGeneralSettings(d); break;
        case 'servermanager': renderServerManagerSettings(d); break;
        case 'jtc': renderJtcSettings(d); break;
        case 'triggers': renderTriggersSettings(d); break;
        case 'tickets': renderTicketSettings(d); break;
        case 'welcome': renderWelcomeSettings(d); break;
        case 'serverlogs': renderServerLogsSettings(d); break;
        case 'msgdeletelog': renderMsgDeleteLog(d); break;
        case 'autorole': renderAutoroleSettings(d); break;
        case 'verify': renderVerifySettings(d); break;
        case 'counting': renderCountingSettings(d); break;
        case 'leveling': renderLevelingSettings(d); break;
        case 'reactionroles': renderReactionRolesSettings(d); break;
        case 'ccmds': renderCcmdsSettings(d); break;
        case 'serverstats': renderServerStatsSettings(d); break;
        case 'autoreact': renderAutoreactSettings(d); break;
        case 'media': renderMediaSettings(d); break;
        case 'quarantine': renderQuarantineSettings(d); break;
        case 'persona': renderPersonaSettings(d); break;
        case 'morning': renderMorningSettings(d); break;
        case 'automations': renderAutomationsSettings(d); break;
        default: break;
      }
    } catch (e) {
      showToast(`Failed to load ${panel}: ${e.message}`, 'error');
    }
  }

  function renderChipArray(containerId, arr, labelFn, colorClass, onRemove) {
    if (!arr.length) {
      setHTML(containerId, '<span class="text-[11px] font-mono text-on-surface-variant">None configured</span>');
      return;
    }
    setHTML(
      containerId,
      arr
        .map(
          (id) => `
        <span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full ${colorClass} font-mono text-[11px]">
          <span>${escHtml(labelFn(id))}</span>
          <button type="button" data-chip-del="${escHtml(id)}" class="hover:text-error font-bold">×</button>
        </span>`
        )
        .join('')
    );
    document.querySelectorAll(`#${containerId} [data-chip-del]`).forEach((b) => {
      b.addEventListener('click', () => onRemove(b.getAttribute('data-chip-del')));
    });
  }

  function renderGeneralSettings(d) {
    setVal('genPrefix', d.prefix || '!');
    const hex = d.accentColor || '#00f0ff';
    setVal('genAccentColor', hex);
    setVal('genAccentHex', hex);
    setChecked('genShortcutsEnabled', d.shortcutsEnabled !== false);
    setChecked('genRrDmsEnabled', d.rrDmsEnabled !== false);
    setVal('genMaxWarnings', d.maxWarnings ?? 3);
    setVal('genAntiNukePunishment', d.antiNukePunishment || 'ban');
    setVal('genAntiNukeThreshold', d.antiNukeThreshold ?? 1);
    setVal('genStarboardThreshold', d.starboardThreshold ?? 3);
    setChecked('genAiModeEnabled', d.aiModeEnabled);
    setChecked('genAiMentionEnabled', d.aiMentionEnabled !== false);

    populateChannelSelect('genAiChannel', d.aiChannelId, [0, 5], '— Disabled —', 'genAiChannelId');
    populateChannelSelect('genSecurityLogChannel', d.securityLogChannelId, [0, 5], '— None —', 'genSecurityLogChannelId');
    populateChannelSelect('genStarboardChannel', d.starboardChannelId, [0, 5], '— Disabled —', 'genStarboardChannelId');
    populateChannelSelect('genSuggestionChannel', d.suggestionChannelId, [0, 5], '— Disabled —', 'genSuggestionChannelId');
    populateChannelSelect('genInviteChannel', d.inviteChannelId, [0, 5], '— Disabled —', 'genInviteChannelId');
    populateChannelSelect('genRateChannel', d.rateChannelId, [0, 5], '— Disabled —', 'genRateChannelId');
    populateChannelSelect('genQuoteChannel', d.quoteChannelId, [0, 5], '— Disabled —', 'genQuoteChannelId');
    populateChannelSelect('genStatsChannel', d.statsChannelId, [0, 5], '— Unrestricted (All Channels) —', 'genStatsChannelId');
    populateChannelSelect('genHomeVc', d.homeVcId, [2, 13], '— Select voice channel —', 'genHomeVcId');

    populateRoleSelect('genAuthAdminRole', '', '— Pick Admin role —');
    populateRoleSelect('genAuthModRole', '', '— Pick Mod role —');
    populateRoleSelect('genAuthStaffRole', '', '— Pick Staff role —');
    populateChannelSelect('genIgnoreChan', '', [0, 5], '— Pick Channel to ignore —');
    populateChannelSelect('genIgnoreCat', '', [4], '— Pick Category to ignore —');

    state.generalDraft = {
      authRoles: {
        admin: [...(d.authRoles?.admin || [])],
        mod: [...(d.authRoles?.mod || [])],
        staff: [...(d.authRoles?.staff || [])],
      },
      ignoredChannels: [...(d.ignoredChannels || [])],
      ignoredCategories: [...(d.ignoredCategories || [])],
    };
    redrawGeneralChips();
  }

  function redrawGeneralChips() {
    const g = state.generalDraft;
    renderChipArray('genAuthAdminList', g.authRoles.admin, roleLabel, 'bg-rose-500/20 text-rose-300 border border-rose-500/35', (id) => {
      g.authRoles.admin = g.authRoles.admin.filter((x) => x !== id);
      redrawGeneralChips();
    });
    renderChipArray('genAuthModList', g.authRoles.mod, roleLabel, 'bg-amber-500/20 text-amber-300 border border-amber-500/35', (id) => {
      g.authRoles.mod = g.authRoles.mod.filter((x) => x !== id);
      redrawGeneralChips();
    });
    renderChipArray('genAuthStaffList', g.authRoles.staff, roleLabel, 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/35', (id) => {
      g.authRoles.staff = g.authRoles.staff.filter((x) => x !== id);
      redrawGeneralChips();
    });
    renderChipArray('genIgnoreChanList', g.ignoredChannels, channelLabel, 'bg-surface-container-high text-primary border border-outline-variant/30', (id) => {
      g.ignoredChannels = g.ignoredChannels.filter((x) => x !== id);
      redrawGeneralChips();
    });
    renderChipArray('genIgnoreCatList', g.ignoredCategories, channelLabel, 'bg-surface-container-high text-violet-300 border border-violet-500/30', (id) => {
      g.ignoredCategories = g.ignoredCategories.filter((x) => x !== id);
      redrawGeneralChips();
    });
  }

  function renderJtcSettings(d) {
    const j = d.jtc || {};
    populateChannelSelect('jtcHomeVc', d.homeVcId, [2, 13], '— Select voice channel —', 'jtcHomeVcId');
    populateChannelSelect('jtcLobbyChannel', j.lobbyChannelId, [2, 13], '— Select lobby VC —', 'jtcLobbyChannelId');
    populateChannelSelect('jtcSecondaryLobbyChannel', j.secondaryLobbyChannelId, [2, 13], '— Optional 2nd lobby —', 'jtcSecondaryLobbyChannelId');
    populateChannelSelect('jtcCategory', j.categoryId, [4], '— Select category —', 'jtcCategoryId');
    populateChannelSelect('jtcPanelChannel', j.panelChannelId, [0, 5], '— Select panel text channel —', 'jtcPanelChannelId');
    populateRoleSelect('jtcVoiceRole', d.voiceRoleId, '— Disabled —', 'jtcVoiceRoleId');
    populateRoleSelect('jtcBumpRole', '', '— Select bump role —');

    const hvBadge = $('jtcHomeVcBadge');
    if (d.homeVcId && d.homeVcConnected) {
      if (hvBadge) {
        hvBadge.textContent = 'CONNECTED 24/7';
        hvBadge.className = 'px-2.5 py-1 rounded-full font-mono text-[10px] font-bold uppercase tracking-wider bg-secondary-container/25 text-secondary border border-secondary/40';
      }
      setText('jtcHomeVcStatusLine', `Live in ${channelLabel(d.homeVcId)} — 24/7 Opus keep-alive active.`);
    } else if (d.homeVcId) {
      if (hvBadge) {
        hvBadge.textContent = 'BOUND / OFFLINE';
        hvBadge.className = 'px-2.5 py-1 rounded-full font-mono text-[10px] font-bold uppercase tracking-wider bg-primary-container/20 text-primary-container border border-primary-container/40';
      }
      const cur = d.currentVoiceChannelName ? `#${d.currentVoiceChannelName}` : 'Disconnected';
      setText('jtcHomeVcStatusLine', `Configured: ${channelLabel(d.homeVcId)} (Current bot VC: ${cur}).`);
    } else {
      if (hvBadge) {
        hvBadge.textContent = 'UNSET';
        hvBadge.className = 'px-2.5 py-1 rounded-full font-mono text-[10px] font-bold uppercase tracking-wider bg-surface-container-highest text-on-surface-variant border border-outline-variant/40';
      }
      setText(
        'jtcHomeVcStatusLine',
        d.currentVoiceChannelName
          ? `No Home VC saved (bot is currently in #${d.currentVoiceChannelName}).`
          : 'No 24/7 Home Voice Channel configured.'
      );
    }

    setChecked('jtcAutoVcStatus', d.autoVcStatus);
    setVal('jtcCustomVcStatuses', (d.customVcStatuses || []).join(', '));
    const vcOn = d.vcStatusEnabled !== false;
    const vcsBadge = $('jtcBotVcStatusBadge');
    if (vcsBadge) {
      vcsBadge.textContent = vcOn ? 'AUTO ROTATING' : (d.customBotVcStatus ? 'CUSTOM STATUS' : 'OFF (MANUAL)');
      vcsBadge.className = vcOn
        ? 'px-2.5 py-1 rounded-full font-mono text-[10px] font-bold uppercase bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
        : 'px-2.5 py-1 rounded-full font-mono text-[10px] font-bold uppercase bg-amber-500/20 text-amber-300 border border-amber-500/40';
    }
    setVal('jtcBotVcStatusInput', d.customBotVcStatus || '');
    setChecked('jtcBumpDisabled', d.bumpDisabled);
    state.jtcDraft.bumpRoleIds = [...(d.bumpRoleIds || [])];
    redrawJtcBumpRoles();

    const tiers = d.tiered || {};
    const tierEntries = Object.entries(tiers);
    setHTML(
      'jtcTierList',
      tierEntries.length
        ? tierEntries.map(([k, v]) => `<div>• <b>${escHtml(k)}</b>: ${escHtml(channelLabel(v?.lobbyChannelId || v))}</div>`).join('')
        : 'No tiered VC hubs active (create via !tier in Discord).'
    );

    // VC Protection Shields (!vcprotect, !moveprotect, !cammode)
    const memOpts = '<option value="">— Pick Member —</option>' + (d.cachedMembers || []).map((m) => `<option value="${escHtml(m.id)}">${escHtml(m.displayName)} (@${escHtml(m.username)})</option>`).join('');
    ['jtcVcProtectPick', 'jtcMoveProtectPick'].forEach((id) => { if ($(id)) setHTML(id, memOpts); });
    populateChannelSelect('jtcCamModeVc', '', [2, 13], '— Pick Voice Channel —', 'jtcCamModeVcId');

    const renderProtectedUsers = (elId, users, actionName, colorCls) => {
      if (!$(elId)) return;
      if (!users || !users.length) {
        setHTML(elId, '<span class="text-[11px] font-mono text-outline">No protected users yet.</span>');
        return;
      }
      setHTML(elId, users.map((u) => `
        <span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full ${colorCls} font-mono text-[11px]">
          <span>${escHtml(u.displayName || u.username || u.id)}</span>
          <button type="button" data-vp-rm="${escHtml(u.id)}" data-vp-act="${escHtml(actionName)}" class="hover:text-error font-bold">×</button>
        </span>
      `).join(''));
      document.querySelectorAll(`#${elId} [data-vp-rm]`).forEach((b) => {
        b.addEventListener('click', async () => {
          try {
            const res = await api(`/api/guilds/${state.currentGuildId}/settings/jtc`, {
              method: 'POST',
              body: { action: b.dataset.vpAct, userId: b.dataset.vpRm },
            });
            showToast(res.message || 'Removed', 'info');
            loadSettingsPanel('jtc');
          } catch (err) { showToast(err.message, 'error'); }
        });
      });
    };

    renderProtectedUsers('jtcVcProtectList', d.vcProtectedUsers, 'removeVcProtect', 'bg-cyan-500/15 text-cyan-300 border border-cyan-500/35');
    renderProtectedUsers('jtcMoveProtectList', d.moveProtectedUsers, 'removeMoveProtect', 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/35');

    renderChipArray('jtcCamModeList', d.camModeVcIds || [], channelLabel, 'bg-violet-500/15 text-violet-300 border border-violet-500/35', async (cid) => {
      try {
        const res = await api(`/api/guilds/${state.currentGuildId}/settings/jtc`, {
          method: 'POST',
          body: { action: 'removeCamModeVc', channelId: cid },
        });
        showToast(res.message || 'Removed Camera VC', 'info');
        loadSettingsPanel('jtc');
      } catch (err) { showToast(err.message, 'error'); }
    });
  }

  function redrawJtcBumpRoles() {
    renderChipArray('jtcBumpRoleList', state.jtcDraft.bumpRoleIds, roleLabel, 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/35', (id) => {
      state.jtcDraft.bumpRoleIds = state.jtcDraft.bumpRoleIds.filter((x) => x !== id);
      redrawJtcBumpRoles();
    });
  }

  function renderTriggersSettings(d) {
    const list = d.triggers || [];
    setHTML(
      'trgList',
      list.length
        ? list
            .map(
              (t, i) => `
          <div class="cmd-card ${pickAccent(i)} rounded-xl p-4 space-y-2">
            <div class="flex items-start justify-between gap-2">
              <div class="min-w-0">
                <div class="font-mono text-xs font-bold text-primary truncate">Trigger: "${escHtml(t.match)}"</div>
                ${t.heading ? `<div class="text-xs font-semibold text-on-surface mt-0.5">${escHtml(t.heading)}</div>` : ''}
              </div>
              <button type="button" data-trg-del="${escHtml(t.match)}" class="px-2.5 py-1 rounded bg-error-container text-on-error-container font-mono text-[10px] font-bold uppercase hover:bg-error hover:text-on-error shrink-0">Delete</button>
            </div>
            <p class="text-xs text-on-surface-variant break-words">${escHtml(t.content || '(No body text)')}</p>
            <div class="flex flex-wrap gap-1.5 font-mono text-[10px]">
              ${t.reaction ? `<span class="px-2 py-0.5 rounded bg-surface-container-lowest">React: ${escHtml(t.reaction)}</span>` : ''}
              ${t.rewardXp ? `<span class="px-2 py-0.5 rounded bg-amber-500/20 text-amber-300">+${t.rewardXp} XP</span>` : ''}
              ${t.ghost ? '<span class="px-2 py-0.5 rounded bg-rose-500/20 text-rose-300">Ghost Delete</span>' : ''}
              ${t.gif ? '<span class="px-2 py-0.5 rounded bg-sky-500/20 text-sky-300">GIF</span>' : ''}
            </div>
          </div>`
            )
            .join('')
        : '<div class="col-span-full p-6 text-center font-mono text-xs text-on-surface-variant">No auto triggers created yet.</div>'
    );
    document.querySelectorAll('[data-trg-del]').forEach((b) => {
      b.addEventListener('click', async () => {
        try {
          await api(`/api/guilds/${state.currentGuildId}/settings/triggers`, {
            method: 'POST',
            body: { action: 'delete', match: b.dataset.trgDel },
          });
          showToast('Trigger deleted', 'success');
          loadSettingsPanel('triggers');
        } catch (e) { showToast(e.message, 'error'); }
      });
    });
  }

  function renderTicketSettings(d) {
    populateChannelSelect('tkCategory', d.categoryId, [4], '— Select Category —', 'tkCategoryId');
    populateChannelSelect('tkPanelChannel', d.panelChannelId || d.targetChannelId, [0, 5], '— Select Panel Channel —', 'tkPanelChannelId');
    populateChannelSelect('tkLogChannel', d.logChannelId, [0, 5], '— Select Log Channel —', 'tkLogChannelId');
    populateRoleSelect('tkStaffRole', '', '— Add Staff Role —');
    populateRoleSelect('tkCloseRole', '', '— Add Close-Only Role —');
    setChecked('tkAiTriage', d.aiTriage);

    setVal('tkPanelTitle', d.panelTitle || 'Support Tickets');
    setVal('tkPanelDescription', d.panelDescription || '');
    setVal('tkPanelPlaceholder', d.panelPlaceholder || 'Select the reason for your ticket...');
    setVal('tkPanelImage', d.panelImage || '');
    setVal('tkPanelThumbnail', d.panelThumbnail || '');

    state.ticketsDraft = {
      staffRoleIds: [...(d.staffRoleIds || [])],
      closeTicketRoleIds: [...(d.closeTicketRoleIds || [])],
      panelOptions: [...(d.panelOptions || [])],
    };
    redrawTicketDraft();

    setText('tkActiveCount', d.activeCount ?? 0);
    setText('tkClosedCount', d.closedCount ?? 0);

    const active = d.activeTickets || [];
    setHTML(
      'tkActiveTicketsList',
      active.length
        ? active
            .map(
              (t, i) => `
          <div class="cmd-card ${pickAccent(i)} rounded-lg p-3 flex items-center justify-between gap-2 font-mono text-xs">
            <span class="text-on-surface">#${escHtml(t.channelName || t.textId || t.id)}</span>
            <span class="text-on-surface-variant">Owner: ${escHtml(t.ownerName || t.ownerId || '—')}</span>
          </div>`
            )
            .join('')
        : ''
    );
  }

  function redrawTicketDraft() {
    const td = state.ticketsDraft;
    renderChipArray('tkStaffRolesList', td.staffRoleIds, roleLabel, 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/35', (id) => {
      td.staffRoleIds = td.staffRoleIds.filter((x) => x !== id);
      redrawTicketDraft();
    });
    renderChipArray('tkCloseRolesList', td.closeTicketRoleIds, roleLabel, 'bg-amber-500/20 text-amber-300 border border-amber-500/35', (id) => {
      td.closeTicketRoleIds = td.closeTicketRoleIds.filter((x) => x !== id);
      redrawTicketDraft();
    });
    setHTML(
      'tkPanelOptionsList',
      td.panelOptions.length
        ? td.panelOptions
            .map(
              (o, idx) => `
          <div class="p-2.5 rounded-lg bg-surface-container-lowest border border-outline-variant/25 flex items-center justify-between gap-2 text-xs">
            <div class="min-w-0">
              <span class="font-bold text-primary">${escHtml(o.label)}</span>
              <span class="text-on-surface-variant ml-2">${escHtml(o.description || '')}</span>
            </div>
            <button type="button" data-tk-opt-del="${idx}" class="text-rose-400 font-mono text-[10px] font-bold uppercase shrink-0">Remove</button>
          </div>`
            )
            .join('')
        : '<div class="text-[11px] font-mono text-on-surface-variant">No custom dropdown options yet.</div>'
    );
    document.querySelectorAll('[data-tk-opt-del]').forEach((b) => {
      b.addEventListener('click', () => {
        td.panelOptions.splice(Number(b.dataset.tkOptDel), 1);
        redrawTicketDraft();
      });
    });
  }

  function renderWelcomeSettings(d) {
    const w = d.welcome || {};
    const l = d.leave || {};
    setVal('wlWelcomeColor', d.accentColor || '#00f0ff');

    setChecked('wlWelcomeEnabled', w.enabled);
    populateChannelSelect('wlWelcomeChannel', w.channelId, [0, 5], '— Select channel —', 'wlWelcomeChannelId');
    setVal('wlWelcomeMessage', w.message || '');
    setVal('wlWelcomeTitle', w.title || '');
    setVal('wlWelcomeMsg', w.description || '');
    setVal('wlWelcomeFrom', w.from || '');
    setVal('wlWelcomeFooter', w.footer || '');
    setVal('wlWelcomeImage', w.image || '');
    setVal('wlWelcomeThumb', w.thumbnailUrl || '');
    setVal('wlWelcomeAvatarPos', w.avatarPos || 'thumbnail');
    setVal('wlWelcomeNameFormat', w.nameFormat || 'mention');
    setChecked('wlWelcomeTimestamp', w.timestamp !== false);

    setChecked('wlLeaveEnabled', l.enabled);
    populateChannelSelect('wlLeaveChannel', l.channelId, [0, 5], '— Select channel —', 'wlLeaveChannelId');
    setVal('wlLeaveMessage', l.message || '');
    setVal('wlLeaveTitle', l.title || '');
    setVal('wlLeaveMsg', l.description || '');
    setVal('wlLeaveFrom', l.from || '');
    setVal('wlLeaveFooter', l.footer || '');
    setVal('wlLeaveImage', l.image || '');
    setVal('wlLeaveThumb', l.thumbnailUrl || '');
    setVal('wlLeaveAvatarPos', l.avatarPos || 'thumbnail');
    setVal('wlLeaveNameFormat', l.nameFormat || 'mention');
    setChecked('wlLeaveTimestamp', l.timestamp !== false);
    setChecked('wlLeaveShowDetails', Boolean(l.showDetails));
  }

  const SERVER_LOG_MODULES = [
    ['msgDeletes', 'Message Deletes'],
    ['msgEdits', 'Message Edits'],
    ['joins', 'Member Joins'],
    ['leaves', 'Member Leaves'],
    ['bans', 'Bans & Unbans'],
    ['kicks', 'Member Kicks'],
    ['channels', 'Channel Updates'],
    ['roles', 'Role Updates'],
    ['voice', 'Voice Activity'],
    ['server', 'Server Settings'],
    ['emojis', 'Emojis & Stickers'],
    ['webhooks', 'Webhooks'],
    ['invites', 'Invites'],
  ];

  function renderServerLogsSettings(d) {
    setChecked('slEnabled', d.enabled);
    populateChannelSelect('slDefaultChannel', d.defaultChannelId, [0, 5], '— Select default log channel —', 'slDefaultChannelId');
    populateChannelSelect('slCategory', d.categoryId, [4], '— Select logs category —', 'slCategoryId');

    const mods = d.modules || {};
    const optsHtml = `<option value="">(Use default channel)</option>${(state.guildChannels || [])
      .filter((c) => c.type === 0 || c.type === 5)
      .map((c) => `<option value="${escHtml(c.id)}">#${escHtml(c.name)}</option>`)
      .join('')}`;

    setHTML(
      'slModuleGrid',
      SERVER_LOG_MODULES.map(([key, label], i) => {
        const m = mods[key] || {};
        return `
        <div class="cmd-card ${pickAccent(i)} rounded-xl p-3.5 space-y-2" style="--i:${i % 12}">
          <div class="flex items-center justify-between">
            <span class="font-mono text-xs font-bold text-on-surface">${escHtml(label)}</span>
            <input type="checkbox" class="sl-mod-enabled rounded accent-cyan-400" data-mod="${escHtml(key)}" ${m.enabled ? 'checked' : ''} />
          </div>
          <select class="sl-mod-ch w-full bg-surface-container-lowest border border-outline-variant/25 rounded-lg px-2.5 py-1.5 font-mono text-[11px] text-on-surface outline-none" data-mod="${escHtml(key)}">${optsHtml}</select>
        </div>`;
      }).join('')
    );

    document.querySelectorAll('.sl-mod-ch').forEach((sel) => {
      const m = mods[sel.dataset.mod] || {};
      sel.value = m.channelId || '';
    });
  }

  function renderMsgDeleteLog(d) {
    setChecked('mdlEnabled', d.enabled);
    populateChannelSelect('mdlChannel', d.channelId, [0, 5], '— Select channel —', 'mdlChannelId');
  }

  function renderAutoroleSettings(d) {
    populateRoleSelect('arHumanRole', '', '— Pick Human Role —');
    populateRoleSelect('arBotRole', '', '— Pick Bot Role —');
    populateRoleSelect('arVanityRole', '', '— Pick Vanity Role —');
    setVal('arVanityString', d.vanityString || '');
    state.autoroleDraft = {
      humanRoles: [...(d.autoroleHuman || [])],
      botRoles: [...(d.autoroleBot || [])],
      vanityRoles: [...(d.vanityRole || [])],
    };
    redrawAutoroleChips();
  }

  function redrawAutoroleChips() {
    const ar = state.autoroleDraft;
    renderChipArray('arHumanList', ar.humanRoles, roleLabel, 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/35', (id) => {
      ar.humanRoles = ar.humanRoles.filter((x) => x !== id);
      redrawAutoroleChips();
    });
    renderChipArray('arBotList', ar.botRoles, roleLabel, 'bg-violet-500/20 text-violet-300 border border-violet-500/35', (id) => {
      ar.botRoles = ar.botRoles.filter((x) => x !== id);
      redrawAutoroleChips();
    });
    renderChipArray('arVanityList', ar.vanityRoles, roleLabel, 'bg-pink-500/20 text-pink-300 border border-pink-500/35', (id) => {
      ar.vanityRoles = ar.vanityRoles.filter((x) => x !== id);
      redrawAutoroleChips();
    });
  }

  function renderVerifySettings(d) {
    populateRoleSelect('vrRole', d.roleId, '— Select verified role —', 'vrRoleId');
    populateChannelSelect('vrChannel', d.channelId, [0, 5], '— Select verify channel —', 'vrChannelId');
    setVal('vrMode', d.mode || 'button');
    setText(
      'vrChannelInfo',
      d.channelId ? `Active Verification Panel Channel: ${channelLabel(d.channelId)} (${d.channelId})` : 'No Verification Channel deployed yet — pick a channel and click Deploy Panel Live.'
    );
  }

  function renderCountingSettings(d) {
    populateChannelSelect('ctChannel', d.channelId, [0, 5], '— Disabled —', 'ctChannelId');
    setText('ctCurrentCount', d.currentCount ?? 0);
    setText('ctHighScore', d.highScore ?? 0);
    setText('ctSaves', d.saves ?? 0);
    setVal('ctSavesInput', d.saves ?? 0);
    setChecked('ctAllowMath', d.allowMath);
    setChecked('ctAutoTopic', d.autoTopic);

    const top = d.topCounters || [];
    setHTML(
      'ctTopCountersList',
      top.length
        ? `<div class="font-mono text-[10px] text-outline uppercase">Top Counters</div>` +
            top.map((u, i) => `<div class="text-xs font-mono text-on-surface-variant">#${i + 1} ${escHtml(u.displayName || u.userId)} — <b class="text-primary">${u.count}</b> counts</div>`).join('')
        : ''
    );
  }

  function renderLevelingSettings(d) {
    setChecked('lvEnabled', d.enabled);
    setVal('lvAnnounceMode', d.announceMode || 'current');
    populateChannelSelect('lvAnnounceChannel', d.announceChannelId, [0, 5], '— Select channel —', 'lvAnnounceChannelId');
    populateChannelSelect('lvCmdChannel', d.cmdChannelId, [0, 5], '— Any channel —', 'lvCmdChannelId');
    populateRoleSelect('lvRewardRole', '', '— Pick role —');
    populateRoleSelect('lvMultRole', '', '— Pick role —');

    const rewards = Object.entries(d.roleRewards || {}).sort((a, b) => Number(a[0]) - Number(b[0]));
    setHTML(
      'lvRewardsList',
      rewards.length
        ? rewards
            .map(
              ([lvl, rid]) => `
          <div class="p-2 rounded-lg bg-surface-container flex items-center justify-between font-mono text-xs">
            <span>Level <b class="text-amber-400">${escHtml(lvl)}</b> → ${escHtml(roleLabel(rid))}</span>
            <button type="button" data-lv-rew-del="${escHtml(lvl)}" class="text-rose-400 text-[10px] font-bold uppercase">Remove</button>
          </div>`
            )
            .join('')
        : '<div class="text-[11px] font-mono text-on-surface-variant">No level rewards set.</div>'
    );
    document.querySelectorAll('[data-lv-rew-del]').forEach((b) => {
      b.addEventListener('click', async () => {
        try {
          await api(`/api/guilds/${state.currentGuildId}/settings/leveling`, {
            method: 'POST',
            body: { action: 'removeReward', level: b.dataset.lvRewDel },
          });
          showToast('Reward removed', 'success');
          loadSettingsPanel('leveling');
        } catch (e) { showToast(e.message, 'error'); }
      });
    });

    const mults = Object.entries(d.multipliers || {});
    setHTML(
      'lvMultipliersList',
      mults.length
        ? mults
            .map(
              ([rid, rate]) => `
          <div class="p-2 rounded-lg bg-surface-container flex items-center justify-between font-mono text-xs">
            <span>${escHtml(roleLabel(rid))} → <b class="text-emerald-400">${escHtml(rate)}x XP</b></span>
            <button type="button" data-lv-mult-del="${escHtml(rid)}" class="text-rose-400 text-[10px] font-bold uppercase">Remove</button>
          </div>`
            )
            .join('')
        : '<div class="text-[11px] font-mono text-on-surface-variant">No XP multipliers set.</div>'
    );
    document.querySelectorAll('[data-lv-mult-del]').forEach((b) => {
      b.addEventListener('click', async () => {
        try {
          await api(`/api/guilds/${state.currentGuildId}/settings/leveling`, {
            method: 'POST',
            body: { action: 'removeMultiplier', roleId: b.dataset.lvMultDel },
          });
          showToast('Multiplier removed', 'success');
          loadSettingsPanel('leveling');
        } catch (e) { showToast(e.message, 'error'); }
      });
    });

    const lb = d.leaderboard || d.topUsers || [];
    setHTML(
      'lvLeaderboard',
      lb.length
        ? lb
            .map(
              (u, i) => `
          <div class="cmd-card ${pickAccent(i)} p-2.5 rounded-lg flex items-center justify-between font-mono text-xs">
            <span>#${i + 1} ${escHtml(u.username || u.displayName || u.userId)}</span>
            <span class="text-primary font-bold">Lv ${u.level ?? 0} • ${(u.xp ?? 0).toLocaleString()} XP</span>
          </div>`
            )
            .join('')
        : '<div class="text-xs font-mono text-on-surface-variant">No XP leaderboard activity yet.</div>'
    );
  }

  function renderReactionRolesSettings(d) {
    populateChannelSelect('rrChannel', '', [0, 5], '— Select channel —', 'rrChannelId');
    populateRoleSelect('rrEntryRole', '', '— Select role —', 'rrEntryRoleId');
    redrawReactionDraftEntries();

    const panels = d.panels || [];
    setHTML(
      'rrList',
      panels.length
        ? panels
            .map(
              (p, i) => `
          <div class="cmd-card ${pickAccent(i)} rounded-xl p-4 flex flex-wrap items-start justify-between gap-3">
            <div class="space-y-1.5 min-w-0">
              <div class="font-mono text-xs font-bold text-primary">${escHtml(p.title || 'Role Menu')} <span class="text-outline">(${escHtml(channelLabel(p.channelId))})</span></div>
              <div class="flex flex-wrap gap-1.5">
                ${(p.entries || [])
                  .map((e) => `<span class="px-2 py-0.5 rounded bg-surface-container-lowest font-mono text-[11px]">${escHtml(e.emoji || '•')} ${escHtml(roleLabel(e.roleId))}</span>`)
                  .join('')}
              </div>
              <div class="font-mono text-[10px] text-outline">Message ID: ${escHtml(p.messageId)}</div>
            </div>
            <button type="button" data-rr-del="${escHtml(p.messageId)}" class="px-3 py-1.5 rounded-lg bg-error-container text-on-error-container font-mono text-[10px] font-bold uppercase hover:bg-error hover:text-on-error">Delete Panel</button>
          </div>`
            )
            .join('')
        : '<div class="text-xs font-mono text-on-surface-variant">No reaction role panels registered.</div>'
    );

    document.querySelectorAll('[data-rr-del]').forEach((b) => {
      b.addEventListener('click', async () => {
        try {
          await api(`/api/guilds/${state.currentGuildId}/settings/reactionroles`, {
            method: 'POST',
            body: { action: 'delete', messageId: b.dataset.rrDel },
          });
          showToast('Reaction role panel removed', 'success');
          loadSettingsPanel('reactionroles');
        } catch (e) { showToast(e.message, 'error'); }
      });
    });
  }

  function redrawReactionDraftEntries() {
    setHTML(
      'rrDraftEntriesList',
      state.reactionDraftEntries
        .map(
          (e, i) => `
        <span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-violet-500/20 text-violet-300 border border-violet-500/35 font-mono text-[11px]">
          <span>${escHtml(e.emoji || '')} ${escHtml(roleLabel(e.roleId))}</span>
          <button type="button" data-rr-draft-del="${i}" class="hover:text-error font-bold">×</button>
        </span>`
        )
        .join('')
    );
    document.querySelectorAll('[data-rr-draft-del]').forEach((b) => {
      b.addEventListener('click', () => {
        state.reactionDraftEntries.splice(Number(b.dataset.rrDraftDel), 1);
        redrawReactionDraftEntries();
      });
    });
  }

  let cachedCcmdsData = { commands: {}, managers: [], prefix: '!' };
  function renderCcmdsSettings(d) {
    cachedCcmdsData = d || { commands: {}, managers: [], prefix: '!' };
    if (Array.isArray(d.availableCommands) && d.availableCommands.length) {
      state.availableBotCommands = d.availableCommands;
      setHTML('ccTargetCommandsList', d.availableCommands.map((c) => `<option value="${escHtml(c)}"></option>`).join(''));
    }
    redrawCcmdsList();

    const mgrs = d.managers || [];
    setHTML(
      'ccManagersList',
      mgrs.length
        ? mgrs
            .map(
              (m) => `
          <span class="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/35 font-mono text-xs">
            <span>${escHtml(m.displayName || m.username || m.id)}</span>
            <button type="button" data-cc-mgr-del="${escHtml(m.id)}" class="hover:text-error font-bold">×</button>
          </span>`
            )
            .join('')
        : '<span class="text-xs font-mono text-on-surface-variant">Only server admins can manage !ccmd currently.</span>'
    );
    document.querySelectorAll('[data-cc-mgr-del]').forEach((b) => {
      b.addEventListener('click', async () => {
        try {
          await api(`/api/guilds/${state.currentGuildId}/settings/ccmds`, {
            method: 'POST',
            body: { action: 'revoke', userId: b.dataset.ccMgrDel },
          });
          showToast('Manager revoked', 'success');
          loadSettingsPanel('ccmds');
        } catch (e) { showToast(e.message, 'error'); }
      });
    });
  }

  function redrawCcmdsList() {
    const cmds = cachedCcmdsData.commands || cachedCcmdsData.customCommands || {};
    const prefix = cachedCcmdsData.prefix || '!';
    const filter = ($('ccSearch')?.value || '').trim().toLowerCase();
    const entries = Object.entries(cmds).filter(([a, t]) => !filter || `${a} ${t}`.toLowerCase().includes(filter));

    setHTML(
      'ccList',
      entries.length
        ? entries
            .map(
              ([alias, target], i) => `
          <div class="cmd-card ${pickAccent(i)} rounded-xl p-4 flex flex-col justify-between gap-2.5" style="--i:${i % 12}">
            <div>
              <div class="font-mono text-xs font-bold text-primary">${escHtml(prefix + alias)}</div>
              <div class="font-mono text-[11px] text-on-surface-variant mt-1 truncate">→ ${escHtml(target)}</div>
            </div>
            <div class="flex justify-end">
              <button type="button" data-cc-del="${escHtml(alias)}" class="px-2.5 py-1 rounded bg-error-container text-on-error-container font-mono text-[10px] font-bold uppercase hover:bg-error hover:text-on-error">Delete</button>
            </div>
          </div>`
            )
            .join('')
        : '<div class="col-span-full p-4 text-center font-mono text-xs text-on-surface-variant">No matching custom command shortcuts.</div>'
    );
    document.querySelectorAll('[data-cc-del]').forEach((b) => {
      b.addEventListener('click', async () => {
        try {
          await api(`/api/guilds/${state.currentGuildId}/settings/ccmds`, {
            method: 'POST',
            body: { action: 'delete', alias: b.dataset.ccDel },
          });
          showToast(`Deleted shortcut !${b.dataset.ccDel}`, 'success');
          loadSettingsPanel('ccmds');
        } catch (e) { showToast(e.message, 'error'); }
      });
    });
  }

  function renderServerStatsSettings(d) {
    const st = d.stats || {};
    setVal('ssMode', st.mode || 'status');
    setVal('ssFont', st.font || 'standard');
    setHTML(
      'ssStatus',
      d.configured
        ? `<span class="text-secondary font-bold">ACTIVE</span> — Category: <code>${escHtml(channelLabel(st.categoryId))}</code> • Mode: <b>${escHtml(st.mode || 'status')}</b>`
        : '<span class="text-outline">Server Stats channels are not set up yet. Click Setup / Re-deploy below.</span>'
    );
  }

  function renderAutoreactSettings(d) {
    populateChannelSelect('arctChannel', '', [0, 5], '— Select channel —', 'arctChannelId');
    const rules = Object.entries(d.reacts || d.autoReacts || {});
    setHTML(
      'arctRulesList',
      rules.length
        ? rules
            .map(([chId, emojis], i) => {
              const list = Array.isArray(emojis) ? emojis : [emojis];
              return `
              <div class="cmd-card ${pickAccent(i)} rounded-xl p-3.5 flex items-center justify-between gap-2">
                <div class="font-mono text-xs truncate"><b class="text-primary">${escHtml(channelLabel(chId))}</b> → ${escHtml(list.join(' '))}</div>
                <button type="button" data-arct-del="${escHtml(chId)}" class="px-2.5 py-1 rounded bg-error-container text-on-error-container font-mono text-[10px] font-bold uppercase shrink-0">Remove</button>
              </div>`;
            })
            .join('')
        : '<div class="text-xs font-mono text-on-surface-variant">No auto-react rules configured.</div>'
    );
    document.querySelectorAll('[data-arct-del]').forEach((b) => {
      b.addEventListener('click', async () => {
        try {
          await api(`/api/guilds/${state.currentGuildId}/settings/autoreact`, {
            method: 'POST',
            body: { action: 'remove', channelId: b.dataset.arctDel },
          });
          showToast('Rule removed', 'success');
          loadSettingsPanel('autoreact');
        } catch (e) { showToast(e.message, 'error'); }
      });
    });
  }

  function renderMediaSettings(d) {
    setChecked('mdAutoAll', d.autoMediaAll);
    populateChannelSelect('mdChannel', d.mediaChannelId, [0, 5], '— Select channel —', 'mdChannelId');
  }

  function renderQuarantineSettings(d) {
    populateRoleSelect('qtRole', d.quarantineRoleId, '— Select quarantine role —', 'qtRoleId');
    populateChannelSelect('qtCategory', d.quarantineCategoryId, [4], '— Select category —', 'qtCategoryId');
    populateChannelSelect('qtChannel', d.quarantineChannelId, [0, 5], '— Select text channel —', 'qtChannelId');
    populateChannelSelect('qtVcChannel', d.quarantineVcId, [2, 13], '— Select VC channel —', 'qtVcChannelId');

    setChecked('gkEnabled', d.gatekeeperEnabled);
    setVal('gkMinAge', d.gatekeeperMinAge ?? 24);
    setVal('gkAction', d.gatekeeperAction || 'quarantine');
    setChecked('gkRequireAvatar', d.gatekeeperRequireAvatar);
    setText('qtCount', d.quarantinedCount ?? 0);

    setText(
      'qtStatus',
      d.quarantineRoleId && d.quarantineChannelId
        ? `Ready: Role ${roleLabel(d.quarantineRoleId)} • Text ${channelLabel(d.quarantineChannelId)} • Category ${channelLabel(d.quarantineCategoryId)}`
        : 'Quarantine not fully configured yet — click Run Auto Setup or assign IDs manually below.'
    );
  }

  function redrawSmSelectedGames() {
    const ids = state.serverManagerDraft?.gameIds || [];
    const names = state.serverManagerDraft?.gameNames || {};
    renderChipArray(
      'smSelectedGamesChips',
      ids,
      (id) => names[id] || `App (${id})`,
      'bg-violet-500/20 text-violet-200 border border-violet-500/35',
      (id) => {
        state.serverManagerDraft.gameIds = state.serverManagerDraft.gameIds.filter((x) => x !== id);
        redrawSmSelectedGames();
      }
    );
  }

  function renderSmGameSearchChips(games = []) {
    const sel = new Set(state.serverManagerDraft?.gameIds || []);
    setHTML(
      'smGameSearchResults',
      (games || []).length
        ? games
            .map((g) => {
              const chosen = sel.has(String(g.id));
              return `
                <button type="button" data-sm-pick-game="${escHtml(g.id)}" data-sm-game-name="${escHtml(g.name)}" class="px-2.5 py-1 rounded-full font-mono text-[11px] border transition-colors ${chosen ? 'bg-primary-container text-on-primary border-primary-container font-bold' : 'bg-surface-container-lowest text-on-surface-variant border-outline-variant/30 hover:border-primary-container'}">
                  ${chosen ? '✓ ' : '+ '}${escHtml(g.name)}
                </button>`;
            })
            .join('')
        : '<span class="text-[11px] font-mono text-outline">No matching games found.</span>'
    );
    document.querySelectorAll('[data-sm-pick-game]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const gid = btn.dataset.smPickGame;
        const gname = btn.dataset.smGameName || gid;
        if (!gid) return;
        const arr = state.serverManagerDraft.gameIds || [];
        state.serverManagerDraft.gameNames[gid] = gname;
        if (arr.includes(gid)) {
          state.serverManagerDraft.gameIds = arr.filter((x) => x !== gid);
        } else if (arr.length < 20) {
          state.serverManagerDraft.gameIds = [...arr, gid];
        } else {
          showToast('Discord supports at most 20 games on a server profile.', 'error');
        }
        redrawSmSelectedGames();
        renderSmGameSearchChips(games);
      });
    });
  }

  function renderServerManagerSettings(d) {
    const idn = d.identity || {};
    const saf = d.safety || {};
    const prof = d.profile || {};

    setVal('smName', idn.name || '');
    setVal('smDescription', idn.description || '');
    setVal('smVanityReadonly', idn.vanityURLCode ? `discord.gg/${idn.vanityURLCode}` : 'None (Boost Level 3 required)');
    setVal('smIconInput', '');
    setVal('smBannerInput', '');
    setVal('smSplashInput', '');
    setVal('smDiscoveryInput', '');
    setText('smBoostBadge', `Level ${idn.premiumTier || 0} (${idn.premiumSubscriptionCount || 0} Boosts)`);

    const locSel = $('smLocale');
    if (locSel) {
      locSel.innerHTML = (d.locales || [{ label: 'English (US)', value: 'en-US' }])
        .map((o) => `<option value="${escHtml(o.value)}">${escHtml(o.label)}</option>`)
        .join('');
      locSel.value = idn.preferredLocale || 'en-US';
    }

    setVal('smVerifLevel', saf.verificationLevel ?? 0);
    setVal('smExplicitFilter', saf.explicitContentFilter ?? 0);
    setVal('smNotifLevel', saf.defaultMessageNotifications ?? 0);
    setVal('smAfkTimeout', saf.afkTimeout ?? 300);
    setChecked('smBoostBar', saf.premiumProgressBarEnabled);
    setChecked('smInvitesDisabled', saf.invitesDisabled);

    populateChannelSelect('smAfkChannel', saf.afkChannelId || '', [2, 13], '— No AFK VC —');
    populateChannelSelect('smSystemChannel', saf.systemChannelId || '', [0, 5], '— None —');
    populateChannelSelect('smRulesChannel', saf.rulesChannelId || '', [0, 5], '— None —');
    populateChannelSelect('smPublicUpdatesChannel', saf.publicUpdatesChannelId || '', [0, 5], '— None —');

    const syncBadge = $('smProfileSyncBadge');
    if (syncBadge) {
      syncBadge.textContent = prof.liveSynced ? 'LIVE DISCORD PROFILE SYNCED' : 'LOCAL FALLBACK';
      syncBadge.className = prof.liveSynced
        ? 'font-mono text-[10px] px-2.5 py-1 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
        : 'font-mono text-[10px] px-2.5 py-1 rounded-full bg-surface-container-high text-on-surface-variant';
    }

    setVal('smVisibility', String(prof.visibility || 1));
    setVal('smTag', prof.tag || '');
    setVal('smBrandColor', prof.brandColor || '');

    const traitsLines = (prof.traits || [])
      .slice(0, 5)
      .map((t) => (typeof t === 'string' ? t : `${t.emoji_name || ''}${t.emoji_name ? ' | ' : ''}${t.label || ''}`.trim()))
      .filter(Boolean);
    setVal('smTraitsInput', traitsLines.join('\n'));

    const gameNames = {};
    (d.popularGames || []).forEach((g) => { gameNames[String(g.id)] = g.name; });
    (prof.gamesResolved || []).forEach((g) => { gameNames[String(g.id)] = g.name; });
    state.serverManagerDraft = {
      gameIds: (prof.gameIds || []).map(String),
      gameNames,
    };
    redrawSmSelectedGames();
    renderSmGameSearchChips(d.popularGames || []);
  }

  function redrawPersonaAiChannels() {
    renderChipArray(
      'aiModeChannelChips',
      state.personaAiChannelIds || [],
      channelLabel,
      'bg-cyan-500/15 text-cyan-300 border border-cyan-500/35',
      (cid) => {
        state.personaAiChannelIds = (state.personaAiChannelIds || []).filter((x) => x !== cid);
        redrawPersonaAiChannels();
      }
    );
  }

  function renderPersonaSettings(d) {
    const personas = d.available || [];
    const current = d.current || 'default';
    setHTML(
      'personaGrid',
      personas
        .map((p, i) => {
          const key = p.key || p.id || p;
          const active = key === current;
          return `
          <button type="button" data-persona="${escHtml(key)}" class="cmd-card ${active ? 'cmd-accent-cyan ring-2 ring-primary-container' : pickAccent(i)} rounded-xl p-5 text-left space-y-2 transition-all">
            <div class="flex items-center justify-between">
              <span class="font-mono text-sm font-bold text-on-surface">${escHtml(p.name || key)}</span>
              ${active ? '<span class="px-2 py-0.5 rounded-full bg-primary-container text-on-primary font-mono text-[9px] font-bold uppercase">ACTIVE</span>' : ''}
            </div>
            <p class="text-xs text-on-surface-variant">${escHtml(p.desc || p.description || '')}</p>
          </button>`;
        })
        .join('')
    );
    document.querySelectorAll('[data-persona]').forEach((b) => {
      b.addEventListener('click', async () => {
        try {
          await api(`/api/guilds/${state.currentGuildId}/settings/persona`, {
            method: 'POST',
            body: { key: b.dataset.persona },
          });
          showToast(`AI Persona set to ${b.dataset.persona}`, 'success');
          loadSettingsPanel('persona');
        } catch (e) { showToast(e.message, 'error'); }
      });
    });

    setChecked('aiModeDashEnabled', d.aiModeEnabled);
    setChecked('aiMentionDashEnabled', d.aiMentionEnabled !== false);
    populateChannelSelect('aiModeChannelSelect', '', [0, 5], '— Pick text channel —');
    state.personaAiChannelIds = Array.isArray(d.aiChannelIds) ? [...d.aiChannelIds] : [];
    redrawPersonaAiChannels();
  }

  function renderMorningSettings(d) {
    setChecked('mnEnabled', d.enabled);
    populateChannelSelect('mnChannel', d.channelId, [0, 5], '— Select channel —', 'mnChannelId');
    setVal('mnTimezone', d.timezone || 'Asia/Kolkata');

    const ping = d.ping || 'none';
    if (ping === 'everyone' || ping === 'here' || ping === 'none') {
      setVal('mnPing', ping);
      populateRoleSelect('mnPingRole', '', '— Select role —', 'mnPingRoleId');
    } else {
      setVal('mnPing', 'role');
      populateRoleSelect('mnPingRole', ping, '— Select role —', 'mnPingRoleId');
    }
    setVal('mnFooterText', d.footerText || '');
    setVal('mnCustomQuotes', Array.isArray(d.customQuotes) ? d.customQuotes.join('\n') : '');
    setText('mnLastSent', d.lastSentDate || 'Never');
  }

  function renderAutomationsSettings(d) {
    populateChannelSelect('autoStickyChannel', '', [0, 5], '— Select channel —', 'autoStickyChannelId');
    populateChannelSelect('autoModmailChannel', d.modmail?.channelId || '', [0, 5], '— Disabled / None —');
    populateChannelSelect('autoStockChannel', d.stock?.channelId || '', [0, 5], '— Disabled / None —');
    populateChannelSelect('autoBdayChannel', d.birthday?.channelId || '', [0, 5], '— Disabled —');
    populateChannelSelect('autoNewsChannel', d.news?.channelId || '', [0, 5], '— Select News Channel —');
    populateRoleSelect('autoNewsRole', d.news?.roleId || '', '— No Ping Role —');

    // Stickies list
    const stickies = d.stickies || [];
    setHTML(
      'autoStickiesList',
      stickies.length
        ? stickies
            .map(
              (s, i) => `
          <div class="cmd-card ${pickAccent(i)} rounded-lg p-3 flex items-start justify-between gap-2 font-mono text-xs">
            <div class="min-w-0 space-y-1">
              <div class="flex items-center gap-1.5 flex-wrap">
                <span class="font-bold text-primary">#${escHtml(s.channelName || s.channelId)}</span>
                <span class="px-1.5 py-0.5 rounded bg-surface-container text-[9px] uppercase ${s.mode === 'payload' ? 'text-amber-300 border border-amber-500/30' : 'text-cyan-300 border border-cyan-500/30'}">${s.mode === 'payload' ? 'Pinned UI Card' : 'Text Card'}</span>
              </div>
              <div class="text-[11px] text-on-surface-variant break-words">${escHtml(s.mode === 'payload' ? s.previewTitle : (s.content || '').slice(0, 140))}</div>
              ${s.footerText ? `<div class="text-[10px] text-outline">Footer: ${escHtml(s.footerText)}</div>` : ''}
            </div>
            <button type="button" data-sticky-unset="${escHtml(s.channelId)}" class="px-2.5 py-1 rounded bg-error-container text-on-error-container text-[10px] font-bold uppercase hover:bg-error hover:text-on-error shrink-0">Unset</button>
          </div>`
            )
            .join('')
        : '<div class="text-xs font-mono text-outline p-2">No sticky messages or pinned UIs configured yet.</div>'
    );
    document.querySelectorAll('[data-sticky-unset]').forEach((b) => {
      b.addEventListener('click', async () => {
        try {
          const res = await api(`/api/guilds/${state.currentGuildId}/settings/automations`, {
            method: 'POST',
            body: { action: 'unsetSticky', channelId: b.dataset.stickyUnset },
          });
          showToast(res.message || 'Sticky unset!', 'info');
          loadSettingsPanel('automations');
        } catch (err) { showToast(err.message, 'error'); }
      });
    });

    // AutoNick
    const an = d.autonick || {};
    setChecked('autoNickEnabled', an.enabled);
    setVal('autoNickPrefix', an.prefix || '');
    setVal('autoNickSuffix', an.suffix || '');
    setVal('autoNickLayout', an.layout || '{name}');
    const updateAutoNickPreview = () => {
      const tpl = ($('autoNickLayout')?.value || '').trim();
      const pre = $('autoNickPrefix')?.value || '';
      const suf = $('autoNickSuffix')?.value || '';
      const compiled = (tpl || `${pre ? `${pre} ` : ''}{name}${suf ? ` ${suf}` : ''}`.trim() || '{name}').replace(/\{name\}/gi, 'AthenaUser');
      setText('autoNickPreview', compiled);
    };
    updateAutoNickPreview();

    // ModMail, Stock, Birthday
    setChecked('autoModmailEnabled', d.modmail?.enabled);
    setChecked('autoStockEnabled', d.stock?.enabled);
    setText('autoBdayCount', `${d.birthday?.usersCount || 0} birthdays registered`);

    // News feeds
    const feeds = d.news?.feeds || [];
    setHTML(
      'autoNewsFeedsList',
      feeds.length
        ? feeds
            .map(
              (f) => `
          <div class="p-2 rounded-lg bg-surface-container-lowest border border-outline-variant/20 flex items-center justify-between gap-2 font-mono text-xs">
            <div class="min-w-0">
              <span class="font-bold text-primary">${escHtml(f.name)}</span>
              <span class="text-[10px] text-outline ml-2 truncate">${escHtml(f.url)}</span>
            </div>
            <button type="button" data-news-rm="${escHtml(f.url)}" class="px-2 py-0.5 rounded bg-error-container text-on-error-container text-[10px] font-bold uppercase shrink-0">Del</button>
          </div>`
            )
            .join('')
        : '<div class="text-[11px] font-mono text-outline">No RSS/Atom news feeds added yet.</div>'
    );
    document.querySelectorAll('[data-news-rm]').forEach((b) => {
      b.addEventListener('click', async () => {
        try {
          await api(`/api/guilds/${state.currentGuildId}/settings/automations`, {
            method: 'POST',
            body: { action: 'removeNewsFeed', url: b.dataset.newsRm },
          });
          showToast('News feed removed', 'info');
          loadSettingsPanel('automations');
        } catch (err) { showToast(err.message, 'error'); }
      });
    });
  }

  function renderQuickFindResults(query = '') {
    const q = String(query || '').trim().toLowerCase().replace(/^[!/]/, '');
    const data = state.publicCommands || {};
    const cfgList = data.configCatalog || [];

    const matchingCfgs = cfgList
      .filter((c) => {
        if (!q) return true;
        return `${c.label} ${c.category} ${c.description} ${(c.commands || []).join(' ')} ${(c.keywords || []).join(' ')}`.toLowerCase().includes(q);
      })
      .slice(0, q ? 6 : 5);

    const cmdMatches = searchIndividualCommands(q).slice(0, q ? 10 : 6);

    const sections = [];
    if (matchingCfgs.length) {
      sections.push(`<div class="font-mono text-[10px] text-primary-container uppercase tracking-widest px-1">Configuration Panels (${matchingCfgs.length})</div>`);
      sections.push(
        matchingCfgs
          .map(
            (c) => `
          <button type="button" data-qf-view="${escHtml(c.view)}" data-qf-target="${escHtml(c.targetId || '')}" class="w-full text-left p-2.5 rounded-xl bg-surface-container hover:bg-surface-container-high border border-outline-variant/25 flex items-center justify-between gap-3 transition-colors">
            <div class="min-w-0">
              <div class="font-mono text-xs font-bold text-on-surface truncate">${escHtml(c.label)}</div>
              <div class="text-[11px] text-on-surface-variant truncate">${escHtml(c.description)}</div>
            </div>
            <span class="px-2 py-1 rounded bg-primary-container/20 text-primary-container font-mono text-[10px] font-bold uppercase shrink-0">${escHtml(c.view)} →</span>
          </button>`
          )
          .join('')
      );
    }

    if (cmdMatches.length) {
      sections.push(`<div class="font-mono text-[10px] text-secondary uppercase tracking-widest px-1 pt-1">Commands &amp; Aliases (${cmdMatches.length})</div>`);
      sections.push(
        cmdMatches
          .map(
            ({ cmd, matchedAlias }) => `
          <div class="p-2.5 rounded-xl bg-surface-container-lowest border border-outline-variant/20 flex items-center justify-between gap-2">
            <div class="min-w-0">
              <div class="flex items-center gap-1.5 flex-wrap font-mono text-xs">
                <span class="font-bold text-primary">!${escHtml(cmd.name)}</span>
                ${matchedAlias ? `<span class="text-[10px] px-1.5 py-0.5 rounded bg-primary-container/15 text-primary-container">alias: !${escHtml(matchedAlias)}</span>` : ''}
                ${cmd.hasSlash ? '<span class="text-[10px] px-1.5 py-0.5 rounded bg-secondary/15 text-secondary">/slash</span>' : ''}
              </div>
              <div class="text-[11px] text-on-surface-variant truncate">${escHtml(cmd.description)}</div>
            </div>
            <div class="flex items-center gap-1.5 shrink-0 font-mono text-[10px]">
              <button type="button" data-qf-copy="${escHtml(cmd.usage || `!${cmd.name}`)}" class="px-2 py-1 rounded bg-surface-container-high hover:text-primary">Copy</button>
              <button type="button" data-qf-inspect="${escHtml(cmd.name)}" class="px-2 py-1 rounded bg-surface-container-high hover:text-primary">Info</button>
              ${cmd.configView ? `<button type="button" data-qf-view="${escHtml(cmd.configView)}" data-qf-target="${escHtml(cmd.configTargetId || '')}" class="px-2 py-1 rounded bg-primary-container text-on-primary font-bold">Config →</button>` : ''}
            </div>
          </div>`
          )
          .join('')
      );
    }

    if (!sections.length) {
      setHTML('quickFindResults', '<div class="p-6 text-center font-mono text-xs text-on-surface-variant">No matching commands or config panels found.</div>');
      return;
    }

    setHTML('quickFindResults', sections.join(''));
    document.querySelectorAll('#quickFindResults [data-qf-view]').forEach((b) => {
      b.addEventListener('click', () => {
        $('quickFindModal')?.classList.add('hidden');
        jumpToDashboardTarget(b.dataset.qfView, b.dataset.qfTarget || null);
      });
    });
    document.querySelectorAll('#quickFindResults [data-qf-copy]').forEach((b) => {
      b.addEventListener('click', () => copyToClipboard(b.dataset.qfCopy, 'Copied command'));
    });
    document.querySelectorAll('#quickFindResults [data-qf-inspect]').forEach((b) => {
      b.addEventListener('click', () => {
        $('quickFindModal')?.classList.add('hidden');
        const found = (state.publicCommands?.commands || []).find((c) => c.name === b.dataset.qfInspect);
        if (found) openCmdDetailModal(found);
      });
    });
  }

  async function openQuickFindModal() {
    if (!state.publicCommands) await loadPublicCommands(false);
    $('quickFindModal')?.classList.remove('hidden');
    renderQuickFindResults($('quickFindInput')?.value || '');
    setTimeout(() => $('quickFindInput')?.focus(), 40);
  }

  // --------------------------------------------------------------------------
  // BIND ALL EVENTS
  // --------------------------------------------------------------------------
  async function openDisarmChallengeFlow() {
    $('disarmModal')?.classList.remove('hidden');
    setText('disarmStatusMsg', 'Requesting Server Owner verification challenge...');
    $('disarmOtpGroup')?.classList.add('hidden');
    $('disarmPhraseGroup')?.classList.add('hidden');
    try {
      const ch = await api(`/api/guilds/${state.currentGuildId}/security/disarm/challenge`, { method: 'POST' });
      setText('disarmStatusMsg', ch.message || 'Verification ready.');
      $('disarmOtpGroup')?.classList.toggle('hidden', !ch.requiresOtp);
      $('disarmPhraseGroup')?.classList.toggle('hidden', Boolean(ch.requiresOtp));
    } catch (e) {
      setText('disarmStatusMsg', e.message);
    }
  }

  function bindAllEvents() {
    document.querySelectorAll('[data-nav]').forEach((btn) => {
      btn.addEventListener('click', () => setView(btn.getAttribute('data-nav')));
    });

    [$('sidebarOpenLoginBtn'), $('hdrLoginBtn')].forEach((b) => b?.addEventListener('click', openAuthModal));
    $('heroOpenAuthBtn')?.addEventListener('click', () => {
      if (state.authenticated) setView('overview');
      else openAuthModal();
    });
    $('hdrProfileBtn')?.addEventListener('click', () => {
      if (window.innerWidth < 1024) openMobileDrawer();
      else if (state.authenticated) setView('overview');
    });
    document.querySelectorAll('.wl-tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.wlFilter = btn.dataset.wl || 'all';
        document.querySelectorAll('.wl-tab-btn').forEach((b) => {
          const on = b === btn;
          b.classList.toggle('bg-surface-container', on);
          b.classList.toggle('text-primary-container', on);
          b.classList.toggle('font-bold', on);
          b.classList.toggle('text-on-surface-variant', !on);
        });
        renderAccessView(state.guildData?.access || {});
      });
    });
    $('closeAuthModalBtn')?.addEventListener('click', closeAuthModal);

    $('manualTokenForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const raw = ($('manualTokenInput')?.value || '').trim();
      if (!raw) return;
      try {
        await api('/api/auth/exchange', { method: 'POST', body: { token: raw } });
        closeAuthModal();
        showToast('Authenticated successfully!', 'success');
        await initSession();
      } catch (err) { showToast(err.message, 'error'); }
    });

    $('logoutBtnDesktop')?.addEventListener('click', async () => {
      await api('/api/auth/logout', { method: 'POST' }).catch(() => null);
      state.authenticated = false;
      state.user = null;
      state.ownerStatus = null;
      state.ownerData = null;
      applyAuthUi();
      setView('showcase');
      showToast('Signed out', 'info');
    });

    $('guildSwitcherSelect')?.addEventListener('change', (e) => switchGuild(e.target.value));
    $('mobileGuildSelect')?.addEventListener('change', (e) => switchGuild(e.target.value));
    $('hdrRefreshBtn')?.addEventListener('click', async () => {
      const btn = $('hdrRefreshBtn');
      const icon = btn?.querySelector('.material-symbols-outlined');
      if (btn) btn.disabled = true;
      icon?.classList.add('animate-spin');
      try {
        await switchGuild(state.currentGuildId, { forceRefresh: true });
        showToast('Live data synchronized', 'success');
      } finally {
        if (btn) btn.disabled = false;
        icon?.classList.remove('animate-spin');
      }
    });

    // Shield matrix filter pills & search input
    document.querySelectorAll('.shield-filter-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.shieldFilter = btn.dataset.cat || 'all';
        renderShieldsMatrixGrid(state.guildData?.security?.shields || []);
      });
    });
    $('shieldSearchInput')?.addEventListener('input', (e) => {
      state.shieldSearch = e.target.value || '';
      $('shieldSearchClearBtn')?.classList.toggle('hidden', !state.shieldSearch);
      renderShieldsMatrixGrid(state.guildData?.security?.shields || []);
    });
    $('shieldSearchClearBtn')?.addEventListener('click', () => {
      state.shieldSearch = '';
      setVal('shieldSearchInput', '');
      $('shieldSearchClearBtn')?.classList.add('hidden');
      renderShieldsMatrixGrid(state.guildData?.security?.shields || []);
      $('shieldSearchInput')?.focus();
    });

    // Live !sectrack pause / resume toggle
    $('stPollToggleBtn')?.addEventListener('click', () => {
      state.sectrackPaused = !state.sectrackPaused;
      const paused = state.sectrackPaused;
      setText('stPollToggleBtn', paused ? 'Resume Poll' : 'Pause Poll');
      setText('stLiveLabel', paused ? 'STREAM PAUSED' : 'STREAM LIVE (POLL 5S)');
      const badge = $('stLiveBadge');
      const dot = $('stLiveDot');
      badge?.classList.toggle('text-secondary', !paused);
      badge?.classList.toggle('text-amber-300', paused);
      dot?.classList.toggle('bg-secondary', !paused);
      dot?.classList.toggle('animate-pulse', !paused);
      dot?.classList.toggle('bg-amber-300', paused);
      if (!paused) loadGuildState({ lite: true, silent: true });
    });

    // Security Arm & Disarm
    $('ovArmBtn')?.addEventListener('click', async () => {
      const btn = $('ovArmBtn');
      if (btn) {
        btn.disabled = true;
        setHTML(btn, '<span class="material-symbols-outlined text-[16px] animate-spin">progress_activity</span><span>ARMING 34 SHIELDS...</span>');
      }
      try {
        const res = await api(`/api/guilds/${state.currentGuildId}/security/arm`, { method: 'POST' });
        showToast(res.message || 'All 34 shields armed!', 'success');
        await loadGuildState();
      } catch (e) {
        showToast(e.message, 'error');
      } finally {
        if (btn) btn.disabled = false;
        const armed = Boolean(state.guildData?.security?.isSecured);
        setHTML(btn, `<span class="material-symbols-outlined text-[16px]">sync</span><span>${armed ? 'RE-SYNC 34 SHIELDS' : 'ARM ALL 34 SHIELDS'}</span>`);
      }
    });
    [$('ovDisarmBtn'), $('hdrDisarmBtn')].forEach((b) => b?.addEventListener('click', openDisarmChallengeFlow));
    $('closeDisarmModalBtn')?.addEventListener('click', () => $('disarmModal')?.classList.add('hidden'));
    $('disarmConfirmForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const code = ($('disarmOtpInput')?.value || '').trim();
        const confirmPhrase = ($('disarmPhraseInput')?.value || '').trim();
        const res = await api(`/api/guilds/${state.currentGuildId}/security/disarm/confirm`, {
          method: 'POST',
          body: { code, confirmPhrase },
        });
        $('disarmModal')?.classList.add('hidden');
        showToast(res.message || 'Security disarmed', 'info');
        await loadGuildState();
      } catch (err) { showToast(err.message, 'error'); }
    });

    // Access: Whitelists, Extra Owners, Bot Whitelist
    $('openAddWhitelistBtn')?.addEventListener('click', () => {
      $('whitelistModal')?.classList.remove('hidden');
      const qp = $('wlQuickPick');
      if (qp && state.guildRoles.length) {
        qp.innerHTML = `<option value="">-- Select Role ID --</option>${state.guildRoles.map((r) => `<option value="${escHtml(r.id)}">@${escHtml(r.name)}</option>`).join('')}`;
      }
    });
    $('closeWhitelistModalBtn')?.addEventListener('click', () => $('whitelistModal')?.classList.add('hidden'));
    $('wlQuickPick')?.addEventListener('change', (e) => {
      if (e.target.value) {
        setVal('wlTypeSelect', 'roles');
        setVal('wlTargetIdInput', e.target.value);
      }
    });
    $('whitelistModalForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const type = $('wlTypeSelect')?.value || 'users';
        const targetId = cleanId($('wlTargetIdInput')?.value);
        const scope = $('wlScopeSelect')?.value || 'all';
        const triggerLimit = Number($('wlLimitInput')?.value || 0);
        await api(`/api/guilds/${state.currentGuildId}/whitelist/save`, {
          method: 'POST',
          body: { type, targetId, modules: scope === 'all' ? ['all'] : scope.split(','), triggerLimit },
        });
        $('whitelistModal')?.classList.add('hidden');
        showToast('Whitelist entry saved!', 'success');
        await loadGuildState();
      } catch (err) { showToast(err.message, 'error'); }
    });

    $('addExtraOwnerForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await api(`/api/guilds/${state.currentGuildId}/extra-owners/add`, {
          method: 'POST',
          body: { userId: cleanId($('extraOwnerIdInput')?.value) },
        });
        setVal('extraOwnerIdInput', '');
        showToast('Extra Owner added!', 'success');
        await loadGuildState();
      } catch (err) { showToast(err.message, 'error'); }
    });
    $('addBotWlForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await api(`/api/guilds/${state.currentGuildId}/bot-whitelist/add`, {
          method: 'POST',
          body: { botId: cleanId($('botWlIdInput')?.value) },
        });
        setVal('botWlIdInput', '');
        showToast('Bot whitelisted!', 'success');
        await loadGuildState();
      } catch (err) { showToast(err.message, 'error'); }
    });

    // Controls: Blacklist, Heuristic tester, Honeypot, TagDrag, Snapshots
    $('addBlacklistWordForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const word = ($('blacklistWordInput')?.value || '').trim();
      if (!word) return;
      try {
        await api(`/api/guilds/${state.currentGuildId}/automod`, { method: 'POST', body: { action: 'add_word', word } });
        setVal('blacklistWordInput', '');
        showToast('Word blacklisted', 'success');
        await loadGuildState();
      } catch (err) { showToast(err.message, 'error'); }
    });
    $('heuristicTesterInput')?.addEventListener('input', (e) => {
      const txt = (e.target.value || '').toLowerCase();
      const words = state.guildData?.controls?.automod?.blacklistWords || [];
      const hit = words.find((w) => w && txt.includes(String(w).toLowerCase()));
      setText('heuristicTesterBadge', hit ? `BLOCKED: ${hit}` : 'CLEAN');
      const badge = $('heuristicTesterBadge');
      if (badge) {
        badge.className = `absolute right-2.5 top-3 px-2 py-0.5 rounded font-mono text-[10px] ${
          hit ? 'bg-error/20 text-error' : 'bg-secondary/15 text-secondary'
        }`;
      }
    });

    $('hpPunishmentSelect')?.addEventListener('change', async (e) => {
      try {
        await api(`/api/guilds/${state.currentGuildId}/honeypot`, {
          method: 'POST',
          body: { action: 'punishment', punishment: e.target.value },
        });
        showToast(`Honeypot punishment set to ${e.target.value.toUpperCase()}`, 'success');
      } catch (err) { showToast(err.message, 'error'); }
    });
    $('hpDeployBtn')?.addEventListener('click', async () => {
      try {
        await api(`/api/guilds/${state.currentGuildId}/honeypot`, { method: 'POST', body: { action: 'deploy' } });
        showToast('Honeypot trap deployed!', 'success');
        await loadGuildState();
      } catch (e) { showToast(e.message, 'error'); }
    });
    $('hpRemoveBtn')?.addEventListener('click', async () => {
      try {
        await api(`/api/guilds/${state.currentGuildId}/honeypot`, { method: 'POST', body: { action: 'remove' } });
        showToast('Honeypot trap removed', 'info');
        await loadGuildState();
      } catch (e) { showToast(e.message, 'error'); }
    });

    $('addTagDragForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await api(`/api/guilds/${state.currentGuildId}/tagdrag`, {
          method: 'POST',
          body: {
            action: 'add',
            tag: $('tdTagInput')?.value || '',
            intervalSec: Number($('tdIntervalInput')?.value || 2),
          },
        });
        setVal('tdTagInput', '');
        showToast('Tag Drag rule added!', 'success');
        await loadGuildState();
      } catch (err) { showToast(err.message, 'error'); }
    });

    $('btnManualSnapshot')?.addEventListener('click', async () => {
      try {
        await api(`/api/guilds/${state.currentGuildId}/snapshots/create`, { method: 'POST', body: {} });
        showToast('Time-Machine snapshot created!', 'success');
        await loadGuildState();
      } catch (e) { showToast(e.message, 'error'); }
    });
    $('btnExportJson')?.addEventListener('click', () => {
      if (state.currentGuildId) window.open(`/api/guilds/${state.currentGuildId}/snapshots/export`, '_blank');
    });

    // Allowed Links, GhostPing & Bypass Roles
    const bindAutoModToggle = (elId, keyName) => {
      $(elId)?.addEventListener('change', async (e) => {
        try {
          await api(`/api/guilds/${state.currentGuildId}/automod`, {
            method: 'POST',
            body: { toggles: { [keyName]: Boolean(e.target.checked) } },
          });
          showToast(`${keyName} updated`, 'success');
        } catch (err) {
          e.target.checked = !e.target.checked;
          showToast(err.message, 'error');
        }
      });
    };
    bindAutoModToggle('ctlAntiGhostPingToggle', 'antiGhostPing');
    bindAutoModToggle('ctlAllowAllLinksToggle', 'allowAllLinks');
    bindAutoModToggle('ctlAllowAllInvitesToggle', 'allowInvitesGlobally');

    $('addAllowedLinkForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const domain = ($('allowedLinkDomainInput')?.value || '').trim();
      if (!domain) return;
      try {
        await api(`/api/guilds/${state.currentGuildId}/automod`, { method: 'POST', body: { action: 'add_allowed_link', domain } });
        setVal('allowedLinkDomainInput', '');
        showToast('Allowed domain added!', 'success');
        await loadGuildState();
      } catch (err) { showToast(err.message, 'error'); }
    });
    const addBypassRoleHandler = async (selectId, fieldName) => {
      const roleId = cleanId($(selectId)?.value);
      if (!roleId) return showToast('Select a role first.', 'error');
      try {
        await api(`/api/guilds/${state.currentGuildId}/automod`, {
          method: 'POST',
          body: { action: 'bypass_role', field: fieldName, op: 'add', roleId },
        });
        showToast('Bypass role added!', 'success');
        await loadGuildState();
      } catch (err) { showToast(err.message, 'error'); }
    };
    $('ctlLinkBypassAddBtn')?.addEventListener('click', () => addBypassRoleHandler('ctlLinkBypassRoleSelect', 'linkBypassRoles'));
    $('ctlInviteBypassAddBtn')?.addEventListener('click', () => addBypassRoleHandler('ctlInviteBypassRoleSelect', 'inviteBypassRoles'));
    $('ctlSaveAutoModChannelsBtn')?.addEventListener('click', async () => {
      try {
        const res = await api(`/api/guilds/${state.currentGuildId}/automod`, {
          method: 'POST',
          body: {
            action: 'set_channels_warn',
            maxWarnings: Number($('ctlMaxWarningsInput')?.value || 3),
            linkAllowedChannel: $('ctlLinkAllowedChannelSelect')?.value || '',
            inviteAllowedChannel: $('ctlInviteAllowedChannelSelect')?.value || '',
          },
        });
        showToast(res.message || 'AutoMod thresholds saved!', 'success');
        await loadGuildState();
      } catch (err) { showToast(err.message, 'error'); }
    });

    $('defSavePostureBtn')?.addEventListener('click', async () => {
      try {
        const dkCmds = ($('defDualKeyCommands')?.value || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
        const body = {
          raidAutoShield: isChecked('defRaidAutoShield'),
          raidMode: isChecked('defRaidModeManual'),
          raidJoinThreshold: Number($('defRaidJoinThreshold')?.value || 8),
          raidJoinWindowSec: Number($('defRaidJoinWindowSec')?.value || 5),
          honeypotTimeoutMinutes: Number($('defHpTimeoutMin')?.value || 15),
          anomalyDetection: {
            enabled: isChecked('defAnomalyEnabled'),
            threshold: Number($('defAnomalyThreshold')?.value || 4),
            windowSeconds: Number($('defAnomalyWindow')?.value || 15),
            action: $('defAnomalyAction')?.value || 'softlock',
          },
        };
        if (state.guildData?.clearance?.canManageDualKey !== false && state.guildData?.clearance?.roleLabel) {
          // Include dualKey only if server/bot owner or let backend authorize cleanly if changed
          body.dualKey = { enabled: isChecked('defDualKeyEnabled'), protectedCommands: dkCmds };
        }
        const curDk = state.guildData?.controls?.defense?.dualKey || {};
        const dkUnchanged = Boolean(curDk.enabled) === isChecked('defDualKeyEnabled') &&
          JSON.stringify(curDk.protectedCommands || []) === JSON.stringify(dkCmds);
        if (dkUnchanged) delete body.dualKey;

        const res = await api(`/api/guilds/${state.currentGuildId}/defense-config`, { method: 'POST', body });
        showToast(res.message || 'Defense posture saved!', 'success');
        await loadGuildState();
      } catch (err) { showToast(err.message, 'error'); }
    });

    $('defModModeStartBtn')?.addEventListener('click', async () => {
      try {
        const res = await api(`/api/guilds/${state.currentGuildId}/defense-config`, {
          method: 'POST',
          body: { modModeAction: 'start', modModeMinutes: Number($('defModModeMins')?.value || 15) },
        });
        showToast(res.message || 'ModMode started!', 'success');
        await loadGuildState();
      } catch (err) { showToast(err.message, 'error'); }
    });
    $('defModModeStopBtn')?.addEventListener('click', async () => {
      try {
        const res = await api(`/api/guilds/${state.currentGuildId}/defense-config`, {
          method: 'POST',
          body: { modModeAction: 'stop' },
        });
        showToast(res.message || 'ModMode stopped!', 'info');
        await loadGuildState();
      } catch (err) { showToast(err.message, 'error'); }
    });

    // Incidents clear
    $('clearIncidentsBtn')?.addEventListener('click', async () => {
      if (!window.confirm('Clear all forensic incident logs?')) return;
      try {
        await api(`/api/guilds/${state.currentGuildId}/incidents/clear`, { method: 'POST' });
        showToast('Incident logs cleared', 'info');
        await loadGuildState();
      } catch (e) { showToast(e.message, 'error'); }
    });

    // GENERAL SETTINGS
    $('genAccentColor')?.addEventListener('input', (e) => setVal('genAccentHex', e.target.value));
    $('genAccentHex')?.addEventListener('input', (e) => {
      if (/^#[0-9a-f]{6}$/i.test(e.target.value)) setVal('genAccentColor', e.target.value);
    });
    const addGeneralChip = (arr, selId, inpId) => {
      const id = hybridVal(selId, inpId);
      if (id && !arr.includes(id)) {
        arr.push(id);
        setVal(inpId, '');
        setVal(selId, '');
        redrawGeneralChips();
      }
    };
    $('genAuthAdminAddBtn')?.addEventListener('click', () => addGeneralChip(state.generalDraft.authRoles.admin, 'genAuthAdminRole', 'genAuthAdminRoleId'));
    $('genAuthModAddBtn')?.addEventListener('click', () => addGeneralChip(state.generalDraft.authRoles.mod, 'genAuthModRole', 'genAuthModRoleId'));
    $('genAuthStaffAddBtn')?.addEventListener('click', () => addGeneralChip(state.generalDraft.authRoles.staff, 'genAuthStaffRole', 'genAuthStaffRoleId'));
    $('genIgnoreChanAddBtn')?.addEventListener('click', () => addGeneralChip(state.generalDraft.ignoredChannels, 'genIgnoreChan', 'genIgnoreChanId'));
    $('genIgnoreCatAddBtn')?.addEventListener('click', () => addGeneralChip(state.generalDraft.ignoredCategories, 'genIgnoreCat', 'genIgnoreCatId'));
    $('genIgnoreClearBtn')?.addEventListener('click', () => {
      state.generalDraft.ignoredChannels = [];
      state.generalDraft.ignoredCategories = [];
      redrawGeneralChips();
    });
    $('genSaveBtn')?.addEventListener('click', async () => {
      try {
        await api(`/api/guilds/${state.currentGuildId}/settings/general`, {
          method: 'POST',
          body: {
            prefix: $('genPrefix')?.value || '!',
            accentColor: $('genAccentHex')?.value || $('genAccentColor')?.value || '#00f0ff',
            shortcutsEnabled: isChecked('genShortcutsEnabled'),
            rrDmsEnabled: isChecked('genRrDmsEnabled'),
            maxWarnings: Number($('genMaxWarnings')?.value || 3),
            antiNukePunishment: $('genAntiNukePunishment')?.value || 'ban',
            antiNukeThreshold: Number($('genAntiNukeThreshold')?.value || 1),
            starboardThreshold: Number($('genStarboardThreshold')?.value || 3),
            aiModeEnabled: isChecked('genAiModeEnabled'),
            aiMentionEnabled: isChecked('genAiMentionEnabled'),
            aiChannelId: hybridVal('genAiChannel', 'genAiChannelId') || null,
            securityLogChannelId: hybridVal('genSecurityLogChannel', 'genSecurityLogChannelId') || null,
            starboardChannelId: hybridVal('genStarboardChannel', 'genStarboardChannelId') || null,
            suggestionChannelId: hybridVal('genSuggestionChannel', 'genSuggestionChannelId') || null,
            inviteChannelId: hybridVal('genInviteChannel', 'genInviteChannelId') || null,
            rateChannelId: hybridVal('genRateChannel', 'genRateChannelId') || null,
            quoteChannelId: hybridVal('genQuoteChannel', 'genQuoteChannelId') || null,
            statsChannelId: hybridVal('genStatsChannel', 'genStatsChannelId') || null,
            homeVcId: hybridVal('genHomeVc', 'genHomeVcId') || null,
            authRoles: state.generalDraft.authRoles,
            ignoredChannels: state.generalDraft.ignoredChannels,
            ignoredCategories: state.generalDraft.ignoredCategories,
          },
        });
        const nextHomeVc = hybridVal('genHomeVc', 'genHomeVcId') || '';
        setVal('jtcHomeVc', nextHomeVc);
        setVal('jtcHomeVcId', nextHomeVc);
        showToast('General configuration saved!', 'success');
      } catch (e) { showToast(e.message, 'error'); }
    });

    // 24/7 HOME VC (!sethomevc / !unsethomevc) + JTC & VOICE
    const runHomeVcAction = async (action, channelId = null) => {
      if (action === 'setHomeVc' && !channelId) {
        return showToast('Please select a Voice Channel or paste a Voice Channel ID.', 'error');
      }
      try {
        const res = await api(`/api/guilds/${state.currentGuildId}/settings/jtc`, {
          method: 'POST',
          body: action === 'setHomeVc' ? { action: 'setHomeVc', channelId } : { action: 'unsetHomeVc' },
        });
        showToast(res.message || (action === 'setHomeVc' ? 'Home VC bound & connected!' : 'Home VC unset & disconnected!'), 'success');
        const nextId = res.homeVcId || '';
        setVal('jtcHomeVc', nextId);
        setVal('jtcHomeVcId', nextId);
        setVal('genHomeVc', nextId);
        setVal('genHomeVcId', nextId);
        await Promise.all([loadSettingsPanel('jtc'), loadGuildState()]);
      } catch (e) {
        showToast(e.message, 'error');
      }
    };

    $('jtcSetHomeVcBtn')?.addEventListener('click', () => {
      runHomeVcAction('setHomeVc', hybridVal('jtcHomeVc', 'jtcHomeVcId') || null);
    });
    $('jtcUnsetHomeVcBtn')?.addEventListener('click', () => {
      runHomeVcAction('unsetHomeVc');
    });
    $('genSetHomeVcBtn')?.addEventListener('click', () => {
      runHomeVcAction('setHomeVc', hybridVal('genHomeVc', 'genHomeVcId') || null);
    });
    $('genUnsetHomeVcBtn')?.addEventListener('click', () => {
      runHomeVcAction('unsetHomeVc');
    });
    $('jtcBumpRoleAddBtn')?.addEventListener('click', () => {
      const id = hybridVal('jtcBumpRole', 'jtcBumpRoleId');
      if (id && !state.jtcDraft.bumpRoleIds.includes(id)) {
        state.jtcDraft.bumpRoleIds.push(id);
        setVal('jtcBumpRoleId', '');
        redrawJtcBumpRoles();
      }
    });
    $('jtcSaveBtn')?.addEventListener('click', async () => {
      try {
        await api(`/api/guilds/${state.currentGuildId}/settings/jtc`, {
          method: 'POST',
          body: {
            action: 'saveJtc',
            lobbyChannelId: hybridVal('jtcLobbyChannel', 'jtcLobbyChannelId') || null,
            secondaryLobbyChannelId: hybridVal('jtcSecondaryLobbyChannel', 'jtcSecondaryLobbyChannelId') || null,
            categoryId: hybridVal('jtcCategory', 'jtcCategoryId') || null,
            panelChannelId: hybridVal('jtcPanelChannel', 'jtcPanelChannelId') || null,
          },
        });
        showToast('Join-to-Create saved!', 'success');
        loadSettingsPanel('jtc');
      } catch (e) { showToast(e.message, 'error'); }
    });
    $('jtcClearBtn')?.addEventListener('click', async () => {
      try {
        await api(`/api/guilds/${state.currentGuildId}/settings/jtc`, { method: 'POST', body: { action: 'clearJtc' } });
        showToast('JTC cleared', 'info');
        loadSettingsPanel('jtc');
      } catch (e) { showToast(e.message, 'error'); }
    });
    $('jtcSyncTierBtn')?.addEventListener('click', async () => {
      try {
        await api(`/api/guilds/${state.currentGuildId}/settings/jtc`, { method: 'POST', body: { action: 'syncTierStatuses' } });
        showToast('Tier statuses synchronized!', 'success');
      } catch (e) { showToast(e.message, 'error'); }
    });
    $('jtcMiscSaveBtn')?.addEventListener('click', async () => {
      try {
        const statuses = ($('jtcCustomVcStatuses')?.value || '').split(/[\n,]+/).map((s) => s.trim()).filter(Boolean);
        await api(`/api/guilds/${state.currentGuildId}/settings/jtc`, {
          method: 'POST',
          body: {
            action: 'saveVoiceMisc',
            voiceRoleId: hybridVal('jtcVoiceRole', 'jtcVoiceRoleId') || null,
            autoVcStatus: isChecked('jtcAutoVcStatus'),
            customVcStatuses: statuses,
            bumpDisabled: isChecked('jtcBumpDisabled'),
            bumpRoleIds: state.jtcDraft.bumpRoleIds,
          },
        });
        showToast('Voice & Bump settings saved!', 'success');
      } catch (e) { showToast(e.message, 'error'); }
    });

    $('jtcVcProtectPick')?.addEventListener('change', (e) => {
      if (e.target.value) setVal('jtcVcProtectUserId', e.target.value);
    });
    $('jtcMoveProtectPick')?.addEventListener('change', (e) => {
      if (e.target.value) setVal('jtcMoveProtectUserId', e.target.value);
    });
    $('jtcVcProtectAddBtn')?.addEventListener('click', async () => {
      const userId = hybridVal('jtcVcProtectPick', 'jtcVcProtectUserId');
      if (!userId) return showToast('Select a member or enter a User ID.', 'error');
      try {
        const res = await api(`/api/guilds/${state.currentGuildId}/settings/jtc`, {
          method: 'POST',
          body: { action: 'addVcProtect', userId },
        });
        setVal('jtcVcProtectUserId', '');
        showToast(res.message || 'Added to VC Shield!', 'success');
        loadSettingsPanel('jtc');
      } catch (e) { showToast(e.message, 'error'); }
    });
    $('jtcMoveProtectAddBtn')?.addEventListener('click', async () => {
      const userId = hybridVal('jtcMoveProtectPick', 'jtcMoveProtectUserId');
      if (!userId) return showToast('Select a member or enter a User ID.', 'error');
      try {
        const res = await api(`/api/guilds/${state.currentGuildId}/settings/jtc`, {
          method: 'POST',
          body: { action: 'addMoveProtect', userId },
        });
        setVal('jtcMoveProtectUserId', '');
        showToast(res.message || 'Added to Move Protect!', 'success');
        loadSettingsPanel('jtc');
      } catch (e) { showToast(e.message, 'error'); }
    });
    $('jtcCamModeAddBtn')?.addEventListener('click', async () => {
      const channelId = hybridVal('jtcCamModeVc', 'jtcCamModeVcId');
      if (!channelId) return showToast('Select a Voice Channel.', 'error');
      try {
        const res = await api(`/api/guilds/${state.currentGuildId}/settings/jtc`, {
          method: 'POST',
          body: { action: 'addCamModeVc', channelId },
        });
        setVal('jtcCamModeVcId', '');
        showToast(res.message || 'Camera-Only VC enabled!', 'success');
        loadSettingsPanel('jtc');
      } catch (e) { showToast(e.message, 'error'); }
    });
    const updateBotVcStatusMode = async (mode) => {
      try {
        const res = await api(`/api/guilds/${state.currentGuildId}/settings/jtc`, {
          method: 'POST',
          body: { action: 'setBotVcStatus', mode, customText: $('jtcBotVcStatusInput')?.value || '' },
        });
        showToast(res.message || 'Bot VC status updated!', 'success');
        loadSettingsPanel('jtc');
      } catch (e) { showToast(e.message, 'error'); }
    };
    $('jtcBotVcStatusSetBtn')?.addEventListener('click', () => updateBotVcStatusMode('custom'));
    $('jtcBotVcStatusOnBtn')?.addEventListener('click', () => updateBotVcStatusMode('on'));
    $('jtcBotVcStatusClearBtn')?.addEventListener('click', () => updateBotVcStatusMode('clear'));

    // SERVER MANAGER (!servermanager / !smgr)
    const bindSmFileUpload = (fileId, targetInputId) => {
      $(fileId)?.addEventListener('change', (e) => {
        const file = e.target?.files?.[0];
        if (!file) return;
        if (file.size > 6 * 1024 * 1024) {
          showToast('Image must be under 6MB.', 'error');
          e.target.value = '';
          return;
        }
        const reader = new FileReader();
        reader.onload = () => {
          if (typeof reader.result === 'string') {
            setVal(targetInputId, reader.result);
            showToast('Image loaded — click Apply Identity & Media to save!', 'success');
          }
        };
        reader.readAsDataURL(file);
      });
    };
    bindSmFileUpload('smIconFile', 'smIconInput');
    bindSmFileUpload('smBannerFile', 'smBannerInput');

    $('smSaveIdentityBtn')?.addEventListener('click', async () => {
      try {
        const body = {
          action: 'saveIdentity',
          name: $('smName')?.value || '',
          description: $('smDescription')?.value ?? '',
          preferredLocale: $('smLocale')?.value || 'en-US',
        };
        if (($('smIconInput')?.value || '').trim()) body.iconInput = $('smIconInput').value.trim();
        if (($('smBannerInput')?.value || '').trim()) body.bannerInput = $('smBannerInput').value.trim();
        if (($('smSplashInput')?.value || '').trim()) body.splashInput = $('smSplashInput').value.trim();
        if (($('smDiscoveryInput')?.value || '').trim()) body.discoverySplashInput = $('smDiscoveryInput').value.trim();
        const res = await api(`/api/guilds/${state.currentGuildId}/settings/servermanager`, { method: 'POST', body });
        showToast(res.message || 'Server identity updated!', 'success');
        loadSettingsPanel('servermanager');
      } catch (e) { showToast(e.message, 'error'); }
    });
    $('smSaveSafetyBtn')?.addEventListener('click', async () => {
      try {
        const res = await api(`/api/guilds/${state.currentGuildId}/settings/servermanager`, {
          method: 'POST',
          body: {
            action: 'saveSafetyChannels',
            verificationLevel: Number($('smVerifLevel')?.value || 0),
            explicitContentFilter: Number($('smExplicitFilter')?.value || 0),
            defaultMessageNotifications: Number($('smNotifLevel')?.value || 0),
            afkTimeout: Number($('smAfkTimeout')?.value || 300),
            afkChannelId: $('smAfkChannel')?.value || '',
            systemChannelId: $('smSystemChannel')?.value || '',
            rulesChannelId: $('smRulesChannel')?.value || '',
            publicUpdatesChannelId: $('smPublicUpdatesChannel')?.value || '',
            premiumProgressBarEnabled: isChecked('smBoostBar'),
            invitesDisabled: isChecked('smInvitesDisabled'),
          },
        });
        showToast(res.message || 'Server safety & channels saved!', 'success');
        loadSettingsPanel('servermanager');
      } catch (e) { showToast(e.message, 'error'); }
    });
    const runSmGameSearch = async () => {
      const q = ($('smGameSearchInput')?.value || '').trim();
      try {
        const res = await api(`/api/guilds/${state.currentGuildId}/settings/servermanager/games?q=${encodeURIComponent(q)}`);
        renderSmGameSearchChips(res.games || []);
      } catch (e) { showToast(e.message, 'error'); }
    };
    $('smGameSearchBtn')?.addEventListener('click', runSmGameSearch);
    $('smGameSearchInput')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        runSmGameSearch();
      }
    });
    $('smSaveProfileBtn')?.addEventListener('click', async () => {
      try {
        const traitLines = ($('smTraitsInput')?.value || '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean).slice(0, 5);
        const body = {
          action: 'saveProfile',
          visibility: Number($('smVisibility')?.value || 1),
          gameIds: state.serverManagerDraft?.gameIds || [],
          traitLines,
          tag: $('smTag')?.value || '',
          brandColor: $('smBrandColor')?.value || '',
        };
        const res = await api(`/api/guilds/${state.currentGuildId}/settings/servermanager`, { method: 'POST', body });
        showToast(res.message || 'Server profile updated!', 'success');
        loadSettingsPanel('servermanager');
      } catch (e) { showToast(e.message, 'error'); }
    });

    // AI MODE & MEDICAL COMPANION
    $('aiModeAddChannelBtn')?.addEventListener('click', () => {
      const cid = cleanId($('aiModeChannelSelect')?.value || '');
      if (!cid) return showToast('Pick a text channel first.', 'error');
      if (!state.personaAiChannelIds.includes(cid)) {
        state.personaAiChannelIds.push(cid);
        redrawPersonaAiChannels();
      }
    });
    $('aiModeSaveBtn')?.addEventListener('click', async () => {
      try {
        const res = await api(`/api/guilds/${state.currentGuildId}/settings/persona`, {
          method: 'POST',
          body: {
            aiModeEnabled: isChecked('aiModeDashEnabled'),
            aiMentionEnabled: isChecked('aiMentionDashEnabled'),
            aiChannelIds: state.personaAiChannelIds || [],
          },
        });
        showToast(res.message || 'AI chat mode updated!', 'success');
      } catch (e) { showToast(e.message, 'error'); }
    });

    const runDashboardMedical = async (modeOverride = null) => {
      const mode = modeOverride || ($('medConsultMode')?.value || 'triage');
      const query = modeOverride === 'emergency' ? '' : ($('medConsultInput')?.value || '').trim();
      if (!query && mode !== 'emergency') {
        return showToast('Enter symptoms, lab values, or medication questions first.', 'error');
      }
      const btn = $('medConsultSendBtn');
      const box = $('medConsultResultBox');
      if (btn) { btn.disabled = true; btn.textContent = 'Analyzing...'; }
      try {
        const res = await api(`/api/guilds/${state.currentGuildId}/medical/consult`, {
          method: 'POST',
          body: { mode, query },
        });
        if (box) {
          box.classList.remove('hidden');
          box.textContent = res.answer || 'No response.';
          box.classList.toggle('border-error/60', Boolean(res.redFlag));
          box.classList.toggle('border-emerald-500/30', !res.redFlag);
        }
      } catch (e) { showToast(e.message, 'error'); }
      finally {
        if (btn) { btn.disabled = false; btn.textContent = 'Consult Athena Medical'; }
      }
    };
    $('medConsultSendBtn')?.addEventListener('click', () => runDashboardMedical(null));
    $('medEmergencyQuickBtn')?.addEventListener('click', () => runDashboardMedical('emergency'));

    // TRIGGERS
    $('trgAddBtn')?.addEventListener('click', async () => {
      try {
        await api(`/api/guilds/${state.currentGuildId}/settings/triggers`, {
          method: 'POST',
          body: {
            action: 'add',
            match: $('trgMatch')?.value || '',
            heading: $('trgHeading')?.value || '',
            content: $('trgContent')?.value || '',
            gif: $('trgGif')?.value || '',
            footer: $('trgFooter')?.value || '',
            reaction: $('trgReaction')?.value || '',
            rewardXp: Number($('trgRewardXp')?.value || 0),
            ghost: isChecked('trgGhost'),
          },
        });
        showToast('Trigger saved!', 'success');
        ['trgMatch', 'trgHeading', 'trgContent', 'trgGif', 'trgFooter', 'trgReaction'].forEach((id) => setVal(id, ''));
        setVal('trgRewardXp', 0);
        setChecked('trgGhost', false);
        loadSettingsPanel('triggers');
      } catch (e) { showToast(e.message, 'error'); }
    });
    $('trgClearBtn')?.addEventListener('click', async () => {
      if (!window.confirm('Delete ALL auto triggers?')) return;
      try {
        await api(`/api/guilds/${state.currentGuildId}/settings/triggers`, { method: 'POST', body: { action: 'clear' } });
        showToast('All triggers cleared', 'info');
        loadSettingsPanel('triggers');
      } catch (e) { showToast(e.message, 'error'); }
    });

    // TICKETS
    $('tkStaffAddBtn')?.addEventListener('click', () => {
      const id = hybridVal('tkStaffRole', 'tkStaffRoleId');
      if (id && !state.ticketsDraft.staffRoleIds.includes(id)) {
        state.ticketsDraft.staffRoleIds.push(id);
        setVal('tkStaffRoleId', '');
        redrawTicketDraft();
      }
    });
    $('tkCloseAddBtn')?.addEventListener('click', () => {
      const id = hybridVal('tkCloseRole', 'tkCloseRoleId');
      if (id && !state.ticketsDraft.closeTicketRoleIds.includes(id)) {
        state.ticketsDraft.closeTicketRoleIds.push(id);
        setVal('tkCloseRoleId', '');
        redrawTicketDraft();
      }
    });
    $('tkOptAddBtn')?.addEventListener('click', () => {
      const label = ($('tkOptLabel')?.value || '').trim();
      const description = ($('tkOptDesc')?.value || '').trim();
      if (!label) return showToast('Enter option label first', 'error');
      state.ticketsDraft.panelOptions.push({ label, description });
      setVal('tkOptLabel', '');
      setVal('tkOptDesc', '');
      redrawTicketDraft();
    });
    const saveTickets = async () => {
      await api(`/api/guilds/${state.currentGuildId}/settings/tickets`, {
        method: 'POST',
        body: {
          categoryId: hybridVal('tkCategory', 'tkCategoryId') || null,
          panelChannelId: hybridVal('tkPanelChannel', 'tkPanelChannelId') || null,
          logChannelId: hybridVal('tkLogChannel', 'tkLogChannelId') || null,
          staffRoleIds: state.ticketsDraft.staffRoleIds,
          closeTicketRoleIds: state.ticketsDraft.closeTicketRoleIds,
          aiTriage: isChecked('tkAiTriage'),
          panelTitle: $('tkPanelTitle')?.value || 'Support Tickets',
          panelDescription: $('tkPanelDescription')?.value || '',
          panelPlaceholder: $('tkPanelPlaceholder')?.value || 'Select the reason for your ticket...',
          panelImage: $('tkPanelImage')?.value || null,
          panelThumbnail: $('tkPanelThumbnail')?.value || null,
          panelOptions: state.ticketsDraft.panelOptions,
        },
      });
    };
    $('tkSaveBtn')?.addEventListener('click', async () => {
      try { await saveTickets(); showToast('Ticket config saved!', 'success'); } catch (e) { showToast(e.message, 'error'); }
    });
    $('tkDeployBtn')?.addEventListener('click', async () => {
      try {
        await saveTickets();
        await api(`/api/guilds/${state.currentGuildId}/settings/tickets`, {
          method: 'POST',
          body: { action: 'deploy', panelChannelId: hybridVal('tkPanelChannel', 'tkPanelChannelId') },
        });
        showToast('Ticket panel posted to Discord!', 'success');
      } catch (e) { showToast(e.message, 'error'); }
    });
    $('tkTestBtn')?.addEventListener('click', async () => {
      try {
        await api(`/api/guilds/${state.currentGuildId}/settings/tickets`, {
          method: 'POST',
          body: { action: 'test', panelChannelId: hybridVal('tkPanelChannel', 'tkPanelChannelId') },
        });
        showToast('Ticket test panel sent!', 'success');
      } catch (e) { showToast(e.message, 'error'); }
    });

    // WELCOME & LEAVE
    document.querySelectorAll('.wl-var-chip').forEach((b) => {
      b.addEventListener('click', () => copyToClipboard(b.dataset.var, 'Copied variable'));
    });
    $('wlWelcomeSave')?.addEventListener('click', async () => {
      try {
        await api(`/api/guilds/${state.currentGuildId}/settings/welcome`, {
          method: 'POST',
          body: {
            type: 'welcome',
            enabled: isChecked('wlWelcomeEnabled'),
            channelId: hybridVal('wlWelcomeChannel', 'wlWelcomeChannelId') || null,
            message: $('wlWelcomeMessage')?.value || '',
            title: $('wlWelcomeTitle')?.value || '',
            description: $('wlWelcomeMsg')?.value || '',
            from: $('wlWelcomeFrom')?.value || '',
            footer: $('wlWelcomeFooter')?.value || '',
            image: $('wlWelcomeImage')?.value || '',
            thumbnailUrl: $('wlWelcomeThumb')?.value || '',
            avatarPos: $('wlWelcomeAvatarPos')?.value || 'thumbnail',
            nameFormat: $('wlWelcomeNameFormat')?.value || 'mention',
            timestamp: isChecked('wlWelcomeTimestamp'),
            embedColor: $('wlWelcomeColor')?.value || '#00f0ff',
          },
        });
        showToast('Welcome configuration saved!', 'success');
      } catch (e) { showToast(e.message, 'error'); }
    });
    $('wlLeaveSave')?.addEventListener('click', async () => {
      try {
        await api(`/api/guilds/${state.currentGuildId}/settings/welcome`, {
          method: 'POST',
          body: {
            type: 'leave',
            enabled: isChecked('wlLeaveEnabled'),
            channelId: hybridVal('wlLeaveChannel', 'wlLeaveChannelId') || null,
            message: $('wlLeaveMessage')?.value || '',
            title: $('wlLeaveTitle')?.value || '',
            description: $('wlLeaveMsg')?.value || '',
            from: $('wlLeaveFrom')?.value || '',
            footer: $('wlLeaveFooter')?.value || '',
            image: $('wlLeaveImage')?.value || '',
            thumbnailUrl: $('wlLeaveThumb')?.value || '',
            avatarPos: $('wlLeaveAvatarPos')?.value || 'thumbnail',
            nameFormat: $('wlLeaveNameFormat')?.value || 'mention',
            timestamp: isChecked('wlLeaveTimestamp'),
            showDetails: isChecked('wlLeaveShowDetails'),
            embedColor: $('wlWelcomeColor')?.value || '#00f0ff',
          },
        });
        showToast('Leave configuration saved!', 'success');
      } catch (e) { showToast(e.message, 'error'); }
    });
    $('wlWelcomeTestBtn')?.addEventListener('click', async () => {
      try {
        await api(`/api/guilds/${state.currentGuildId}/settings/welcome`, { method: 'POST', body: { action: 'test', type: 'welcome' } });
        showToast('Test welcome sent to channel!', 'success');
      } catch (e) { showToast(e.message, 'error'); }
    });
    $('wlLeaveTestBtn')?.addEventListener('click', async () => {
      try {
        await api(`/api/guilds/${state.currentGuildId}/settings/welcome`, { method: 'POST', body: { action: 'test', type: 'leave' } });
        showToast('Test leave sent to channel!', 'success');
      } catch (e) { showToast(e.message, 'error'); }
    });

    // SERVER LOGS
    $('slSaveBtn')?.addEventListener('click', async () => {
      try {
        const modules = {};
        document.querySelectorAll('.sl-mod-enabled').forEach((cb) => {
          const mod = cb.dataset.mod;
          const chSel = document.querySelector(`.sl-mod-ch[data-mod="${mod}"]`);
          modules[mod] = { enabled: cb.checked, channelId: chSel?.value || null };
        });
        await api(`/api/guilds/${state.currentGuildId}/settings/serverlogs`, {
          method: 'POST',
          body: {
            enabled: isChecked('slEnabled'),
            defaultChannelId: hybridVal('slDefaultChannel', 'slDefaultChannelId') || null,
            categoryId: hybridVal('slCategory', 'slCategoryId') || null,
            modules,
          },
        });
        showToast('Server logs configuration saved!', 'success');
      } catch (e) { showToast(e.message, 'error'); }
    });
    $('slAutoSetupBtn')?.addEventListener('click', async () => {
      try {
        await api(`/api/guilds/${state.currentGuildId}/settings/serverlogs`, { method: 'POST', body: { action: 'autosetup' } });
        showToast('Server logs channels created!', 'success');
        await loadGuildChannels(state.currentGuildId, true);
        loadSettingsPanel('serverlogs');
      } catch (e) { showToast(e.message, 'error'); }
    });
    $('slTestBtn')?.addEventListener('click', async () => {
      try {
        await api(`/api/guilds/${state.currentGuildId}/settings/serverlogs`, { method: 'POST', body: { action: 'test' } });
        showToast('Test log dispatched!', 'success');
      } catch (e) { showToast(e.message, 'error'); }
    });

    // MESSAGE DELETE LOG
    $('mdlSaveBtn')?.addEventListener('click', async () => {
      try {
        await api(`/api/guilds/${state.currentGuildId}/settings/msgdeletelog`, {
          method: 'POST',
          body: { enabled: isChecked('mdlEnabled'), channelId: hybridVal('mdlChannel', 'mdlChannelId') || null },
        });
        showToast('Message delete log saved!', 'success');
      } catch (e) { showToast(e.message, 'error'); }
    });

    // AUTO ROLE & VANITY
    const addAr = (key, selId, inpId) => {
      const id = hybridVal(selId, inpId);
      if (id && !state.autoroleDraft[key].includes(id)) {
        state.autoroleDraft[key].push(id);
        setVal(inpId, '');
        setVal(selId, '');
        redrawAutoroleChips();
      }
    };
    $('arHumanAddBtn')?.addEventListener('click', () => addAr('humanRoles', 'arHumanRole', 'arHumanRoleId'));
    $('arBotAddBtn')?.addEventListener('click', () => addAr('botRoles', 'arBotRole', 'arBotRoleId'));
    $('arVanityAddBtn')?.addEventListener('click', () => addAr('vanityRoles', 'arVanityRole', 'arVanityRoleId'));
    $('arHumanRole')?.addEventListener('change', () => addAr('humanRoles', 'arHumanRole', 'arHumanRoleId'));
    $('arBotRole')?.addEventListener('change', () => addAr('botRoles', 'arBotRole', 'arBotRoleId'));
    $('arVanityRole')?.addEventListener('change', () => addAr('vanityRoles', 'arVanityRole', 'arVanityRoleId'));
    $('arSaveBtn')?.addEventListener('click', async () => {
      // Auto-commit any currently selected dropdown value or pasted Role ID before saving
      addAr('humanRoles', 'arHumanRole', 'arHumanRoleId');
      addAr('botRoles', 'arBotRole', 'arBotRoleId');
      addAr('vanityRoles', 'arVanityRole', 'arVanityRoleId');
      try {
        const res = await api(`/api/guilds/${state.currentGuildId}/settings/autorole`, {
          method: 'POST',
          body: {
            autoroleHuman: state.autoroleDraft.humanRoles,
            autoroleBot: state.autoroleDraft.botRoles,
            vanityRole: state.autoroleDraft.vanityRoles,
            vanityString: $('arVanityString')?.value || '',
          },
        });
        if (res && Array.isArray(res.autoroleHuman)) {
          renderAutoroleSettings(res);
        }
        if (res?.roleWarnings?.length) {
          showToast(`Saved, but check role hierarchy: ${res.roleWarnings[0]}`, 'info');
        } else {
          showToast('Auto Role & Vanity saved!', 'success');
        }
      } catch (e) { showToast(e.message, 'error'); }
    });

    // VERIFY
    $('vrSaveBtn')?.addEventListener('click', async () => {
      try {
        await api(`/api/guilds/${state.currentGuildId}/settings/verify`, {
          method: 'POST',
          body: {
            roleId: hybridVal('vrRole', 'vrRoleId') || null,
            channelId: hybridVal('vrChannel', 'vrChannelId') || null,
            mode: $('vrMode')?.value || 'button',
          },
        });
        showToast('Verification gate saved!', 'success');
      } catch (e) { showToast(e.message, 'error'); }
    });
    $('vrDeployBtn')?.addEventListener('click', async () => {
      try {
        await api(`/api/guilds/${state.currentGuildId}/settings/verify`, {
          method: 'POST',
          body: {
            action: 'deploy',
            roleId: hybridVal('vrRole', 'vrRoleId'),
            channelId: hybridVal('vrChannel', 'vrChannelId'),
            mode: $('vrMode')?.value || 'button',
          },
        });
        showToast('Verification panel deployed!', 'success');
        loadSettingsPanel('verify');
      } catch (e) { showToast(e.message, 'error'); }
    });
    $('vrDeleteBtn')?.addEventListener('click', async () => {
      try {
        await api(`/api/guilds/${state.currentGuildId}/settings/verify`, { method: 'POST', body: { action: 'delete' } });
        showToast('Verification setup removed', 'info');
        loadSettingsPanel('verify');
      } catch (e) { showToast(e.message, 'error'); }
    });

    // COUNTING
    $('ctSaveBtn')?.addEventListener('click', async () => {
      try {
        await api(`/api/guilds/${state.currentGuildId}/settings/counting`, {
          method: 'POST',
          body: {
            channelId: hybridVal('ctChannel', 'ctChannelId') || null,
            allowMath: isChecked('ctAllowMath'),
            autoTopic: isChecked('ctAutoTopic'),
            saves: Number($('ctSavesInput')?.value || 0),
          },
        });
        showToast('Counting configuration saved!', 'success');
        loadSettingsPanel('counting');
      } catch (e) { showToast(e.message, 'error'); }
    });
    $('ctResetBtn')?.addEventListener('click', async () => {
      try {
        await api(`/api/guilds/${state.currentGuildId}/settings/counting`, { method: 'POST', body: { action: 'reset' } });
        showToast('Counting reset to 0', 'info');
        loadSettingsPanel('counting');
      } catch (e) { showToast(e.message, 'error'); }
    });

    // LEVELING
    $('lvSaveBtn')?.addEventListener('click', async () => {
      try {
        await api(`/api/guilds/${state.currentGuildId}/settings/leveling`, {
          method: 'POST',
          body: {
            enabled: isChecked('lvEnabled'),
            announceMode: $('lvAnnounceMode')?.value || 'current',
            announceChannelId: hybridVal('lvAnnounceChannel', 'lvAnnounceChannelId') || null,
            cmdChannelId: hybridVal('lvCmdChannel', 'lvCmdChannelId') || null,
          },
        });
        showToast('XP & Leveling saved!', 'success');
      } catch (e) { showToast(e.message, 'error'); }
    });
    $('lvRewardAddBtn')?.addEventListener('click', async () => {
      try {
        await api(`/api/guilds/${state.currentGuildId}/settings/leveling`, {
          method: 'POST',
          body: { action: 'addReward', level: Number($('lvRewardLevel')?.value || 0), roleId: hybridVal('lvRewardRole', 'lvRewardRoleId') },
        });
        showToast('Role reward added!', 'success');
        loadSettingsPanel('leveling');
      } catch (e) { showToast(e.message, 'error'); }
    });
    $('lvMultAddBtn')?.addEventListener('click', async () => {
      try {
        await api(`/api/guilds/${state.currentGuildId}/settings/leveling`, {
          method: 'POST',
          body: { action: 'addMultiplier', multiplier: Number($('lvMultRate')?.value || 1), roleId: hybridVal('lvMultRole', 'lvMultRoleId') },
        });
        showToast('XP multiplier saved!', 'success');
        loadSettingsPanel('leveling');
      } catch (e) { showToast(e.message, 'error'); }
    });

    // REACTION ROLES
    $('rrAddEntryBtn')?.addEventListener('click', () => {
      const roleId = hybridVal('rrEntryRole', 'rrEntryRoleId');
      if (!roleId) return showToast('Select a role first', 'error');
      state.reactionDraftEntries.push({
        emoji: ($('rrEntryEmoji')?.value || '').trim(),
        roleId,
        desc: ($('rrEntryDesc')?.value || '').trim(),
      });
      setVal('rrEntryEmoji', '');
      setVal('rrEntryRoleId', '');
      setVal('rrEntryDesc', '');
      redrawReactionDraftEntries();
    });
    $('rrCreateBtn')?.addEventListener('click', async () => {
      try {
        const channelId = hybridVal('rrChannel', 'rrChannelId');
        if (!channelId || !state.reactionDraftEntries.length) return showToast('Pick a channel and add at least one role', 'error');
        await api(`/api/guilds/${state.currentGuildId}/settings/reactionroles`, {
          method: 'POST',
          body: {
            action: 'create',
            channelId,
            title: $('rrTitle')?.value || 'Self-Assign Roles',
            description: $('rrDesc')?.value || '',
            entries: state.reactionDraftEntries,
          },
        });
        state.reactionDraftEntries = [];
        showToast('Role menu posted live!', 'success');
        loadSettingsPanel('reactionroles');
      } catch (e) { showToast(e.message, 'error'); }
    });

    // CCMDS
    $('ccSearch')?.addEventListener('input', redrawCcmdsList);
    $('ccAddBtn')?.addEventListener('click', async () => {
      try {
        await api(`/api/guilds/${state.currentGuildId}/settings/ccmds`, {
          method: 'POST',
          body: { action: 'add', alias: $('ccAlias')?.value || '', command: $('ccCommand')?.value || '' },
        });
        setVal('ccAlias', '');
        setVal('ccCommand', '');
        showToast('Shortcut added!', 'success');
        loadSettingsPanel('ccmds');
      } catch (e) { showToast(e.message, 'error'); }
    });
    $('ccManagerAddBtn')?.addEventListener('click', async () => {
      try {
        await api(`/api/guilds/${state.currentGuildId}/settings/ccmds`, {
          method: 'POST',
          body: { action: 'grant', userId: cleanId($('ccManagerId')?.value) },
        });
        setVal('ccManagerId', '');
        showToast('Manager granted!', 'success');
        loadSettingsPanel('ccmds');
      } catch (e) { showToast(e.message, 'error'); }
    });

    // SERVER STATS
    $('ssSetupBtn')?.addEventListener('click', async () => {
      try {
        await api(`/api/guilds/${state.currentGuildId}/settings/serverstats`, {
          method: 'POST',
          body: { action: 'setup', mode: $('ssMode')?.value || 'status', font: $('ssFont')?.value || 'standard' },
        });
        showToast('Server Stats channels deployed!', 'success');
        await loadGuildChannels(state.currentGuildId, true);
        loadSettingsPanel('serverstats');
      } catch (e) { showToast(e.message, 'error'); }
    });
    $('ssRefreshBtn')?.addEventListener('click', async () => {
      try {
        await api(`/api/guilds/${state.currentGuildId}/settings/serverstats`, { method: 'POST', body: { action: 'refresh' } });
        showToast('Counts refreshed!', 'success');
      } catch (e) { showToast(e.message, 'error'); }
    });
    $('ssDisableBtn')?.addEventListener('click', async () => {
      try {
        await api(`/api/guilds/${state.currentGuildId}/settings/serverstats`, { method: 'POST', body: { action: 'disable' } });
        showToast('Server Stats removed', 'info');
        loadSettingsPanel('serverstats');
      } catch (e) { showToast(e.message, 'error'); }
    });

    // AUTO REACT
    $('arctAddBtn')?.addEventListener('click', async () => {
      try {
        await api(`/api/guilds/${state.currentGuildId}/settings/autoreact`, {
          method: 'POST',
          body: { action: 'save', channelId: hybridVal('arctChannel', 'arctChannelId'), emojis: $('arctEmojis')?.value || '' },
        });
        setVal('arctEmojis', '');
        showToast('Auto-React rule saved!', 'success');
        loadSettingsPanel('autoreact');
      } catch (e) { showToast(e.message, 'error'); }
    });
    $('arctClearBtn')?.addEventListener('click', async () => {
      try {
        await api(`/api/guilds/${state.currentGuildId}/settings/autoreact`, { method: 'POST', body: { action: 'clear' } });
        showToast('All Auto-React rules cleared', 'info');
        loadSettingsPanel('autoreact');
      } catch (e) { showToast(e.message, 'error'); }
    });

    // MEDIA DOWNLOADER
    $('mdSaveBtn')?.addEventListener('click', async () => {
      try {
        await api(`/api/guilds/${state.currentGuildId}/settings/media`, {
          method: 'POST',
          body: { autoMediaAll: isChecked('mdAutoAll'), mediaChannelId: hybridVal('mdChannel', 'mdChannelId') || null },
        });
        showToast('Media Downloader settings saved!', 'success');
      } catch (e) { showToast(e.message, 'error'); }
    });

    // QUARANTINE
    $('qtAutoSetupBtn')?.addEventListener('click', async () => {
      try {
        await api(`/api/guilds/${state.currentGuildId}/settings/quarantine`, { method: 'POST', body: { action: 'autosetup' } });
        showToast('Quarantine vault created!', 'success');
        await Promise.all([loadGuildChannels(state.currentGuildId, true), loadGuildRoles(state.currentGuildId, true)]);
        loadSettingsPanel('quarantine');
      } catch (e) { showToast(e.message, 'error'); }
    });
    $('qtManualSaveBtn')?.addEventListener('click', async () => {
      try {
        await api(`/api/guilds/${state.currentGuildId}/settings/quarantine`, {
          method: 'POST',
          body: {
            quarantineRoleId: hybridVal('qtRole', 'qtRoleId') || null,
            quarantineCategoryId: hybridVal('qtCategory', 'qtCategoryId') || null,
            quarantineChannelId: hybridVal('qtChannel', 'qtChannelId') || null,
            quarantineVcId: hybridVal('qtVcChannel', 'qtVcChannelId') || null,
          },
        });
        showToast('Manual Quarantine configuration saved!', 'success');
      } catch (e) { showToast(e.message, 'error'); }
    });
    $('gkSaveBtn')?.addEventListener('click', async () => {
      try {
        await api(`/api/guilds/${state.currentGuildId}/settings/quarantine`, {
          method: 'POST',
          body: {
            gatekeeperEnabled: isChecked('gkEnabled'),
            gatekeeperMinAge: Number($('gkMinAge')?.value || 0),
            gatekeeperAction: $('gkAction')?.value || 'quarantine',
            gatekeeperRequireAvatar: isChecked('gkRequireAvatar'),
          },
        });
        showToast('Gatekeeper filter saved!', 'success');
      } catch (e) { showToast(e.message, 'error'); }
    });

    // MORNING DISPATCH
    const getMorningPing = () => {
      const sel = $('mnPing')?.value || 'none';
      if (sel === 'role') return hybridVal('mnPingRole', 'mnPingRoleId') || 'none';
      return sel;
    };
    $('mnSaveBtn')?.addEventListener('click', async () => {
      try {
        const quotes = ($('mnCustomQuotes')?.value || '').split('\n').map((s) => s.trim()).filter(Boolean);
        await api(`/api/guilds/${state.currentGuildId}/settings/morning`, {
          method: 'POST',
          body: {
            enabled: isChecked('mnEnabled'),
            channelId: hybridVal('mnChannel', 'mnChannelId') || null,
            timezone: $('mnTimezone')?.value || 'Asia/Kolkata',
            ping: getMorningPing(),
            footerText: $('mnFooterText')?.value || '',
            customQuotes: quotes,
          },
        });
        showToast('Morning Dispatch saved!', 'success');
      } catch (e) { showToast(e.message, 'error'); }
    });
    $('mnTestBtn')?.addEventListener('click', async () => {
      try {
        await api(`/api/guilds/${state.currentGuildId}/settings/morning`, { method: 'POST', body: { action: 'test' } });
        showToast('Test morning greeting sent!', 'success');
      } catch (e) { showToast(e.message, 'error'); }
    });

    // SERVER AUTOMATIONS (Sticky, AutoNick, ModMail, Stock, News, Birthdays)
    $('autoStickySaveBtn')?.addEventListener('click', async () => {
      try {
        const res = await api(`/api/guilds/${state.currentGuildId}/settings/automations`, {
          method: 'POST',
          body: {
            action: 'setSticky',
            channelId: hybridVal('autoStickyChannel', 'autoStickyChannelId'),
            content: $('autoStickyContent')?.value || '',
            footerText: $('autoStickyFooter')?.value || '',
          },
        });
        setVal('autoStickyContent', '');
        showToast(res.message || 'Sticky message pinned!', 'success');
        loadSettingsPanel('automations');
      } catch (e) { showToast(e.message, 'error'); }
    });

    const syncAutoNickLivePreview = () => {
      const tpl = ($('autoNickLayout')?.value || '').trim();
      const pre = $('autoNickPrefix')?.value || '';
      const suf = $('autoNickSuffix')?.value || '';
      const compiled = (tpl || `${pre ? `${pre} ` : ''}{name}${suf ? ` ${suf}` : ''}`.trim() || '{name}').replace(/\{name\}/gi, 'AthenaUser');
      setText('autoNickPreview', compiled);
    };
    ['autoNickPrefix', 'autoNickSuffix', 'autoNickLayout'].forEach((id) => $(id)?.addEventListener('input', syncAutoNickLivePreview));
    $('autoNickSaveBtn')?.addEventListener('click', async () => {
      try {
        const res = await api(`/api/guilds/${state.currentGuildId}/settings/automations`, {
          method: 'POST',
          body: {
            action: 'saveAutonick',
            enabled: isChecked('autoNickEnabled'),
            prefix: $('autoNickPrefix')?.value || '',
            suffix: $('autoNickSuffix')?.value || '',
            layout: $('autoNickLayout')?.value || '{name}',
          },
        });
        showToast(res.message || 'AutoNick saved!', 'success');
      } catch (e) { showToast(e.message, 'error'); }
    });

    $('autoModmailSaveBtn')?.addEventListener('click', async () => {
      try {
        const res = await api(`/api/guilds/${state.currentGuildId}/settings/automations`, {
          method: 'POST',
          body: { action: 'saveModmail', enabled: isChecked('autoModmailEnabled'), channelId: $('autoModmailChannel')?.value || null },
        });
        showToast(res.message || 'ModMail updated!', 'success');
      } catch (e) { showToast(e.message, 'error'); }
    });
    $('autoStockSaveBtn')?.addEventListener('click', async () => {
      try {
        const res = await api(`/api/guilds/${state.currentGuildId}/settings/automations`, {
          method: 'POST',
          body: { action: 'saveStock', enabled: isChecked('autoStockEnabled'), channelId: $('autoStockChannel')?.value || null },
        });
        showToast(res.message || 'Daily Stock channel saved!', 'success');
      } catch (e) { showToast(e.message, 'error'); }
    });
    $('autoBdaySaveBtn')?.addEventListener('click', async () => {
      try {
        const res = await api(`/api/guilds/${state.currentGuildId}/settings/automations`, {
          method: 'POST',
          body: { action: 'saveBirthday', channelId: $('autoBdayChannel')?.value || null },
        });
        showToast(res.message || 'Birthday channel saved!', 'success');
      } catch (e) { showToast(e.message, 'error'); }
    });
    $('autoNewsChannelSaveBtn')?.addEventListener('click', async () => {
      try {
        const res = await api(`/api/guilds/${state.currentGuildId}/settings/automations`, {
          method: 'POST',
          body: {
            action: 'saveNewsChannel',
            channelId: $('autoNewsChannel')?.value || null,
            roleId: $('autoNewsRole')?.value || null,
          },
        });
        showToast(res.message || 'News channel saved!', 'success');
      } catch (e) { showToast(e.message, 'error'); }
    });
    $('autoNewsAddBtn')?.addEventListener('click', async () => {
      try {
        const res = await api(`/api/guilds/${state.currentGuildId}/settings/automations`, {
          method: 'POST',
          body: {
            action: 'addNewsFeed',
            name: $('autoNewsName')?.value || '',
            url: $('autoNewsUrl')?.value || '',
          },
        });
        setVal('autoNewsName', '');
        setVal('autoNewsUrl', '');
        showToast(res.message || 'News feed added!', 'success');
        loadSettingsPanel('automations');
      } catch (e) { showToast(e.message, 'error'); }
    });

    // GLOBAL QUICK-FIND (Ctrl+K) & SIDEBAR NAV FILTER
    const syncQuickFindSelection = () => {
      const items = [...document.querySelectorAll('#quickFindResults button[data-qf-view], #quickFindResults button[data-qf-inspect]')];
      if (!items.length) {
        state.quickFindIdx = -1;
        return;
      }
      if (state.quickFindIdx < 0) state.quickFindIdx = 0;
      if (state.quickFindIdx >= items.length) state.quickFindIdx = items.length - 1;
      items.forEach((el, idx) => {
        const active = idx === state.quickFindIdx;
        el.classList.toggle('ring-2', active);
        el.classList.toggle('ring-primary-container', active);
        if (active) el.scrollIntoView({ block: 'nearest' });
      });
    };

    $('hdrQuickFindBtn')?.addEventListener('click', openQuickFindModal);
    $('hdrBackOverviewBtn')?.addEventListener('click', () => setView('overview'));
    $('closeQuickFindBtn')?.addEventListener('click', () => $('quickFindModal')?.classList.add('hidden'));
    $('quickFindModal')?.addEventListener('click', (e) => {
      if (e.target === $('quickFindModal')) $('quickFindModal')?.classList.add('hidden');
    });
    $('quickFindInput')?.addEventListener('input', (e) => {
      const val = e.target.value || '';
      $('quickFindClearBtn')?.classList.toggle('hidden', !val);
      state.quickFindIdx = 0;
      renderQuickFindResults(val);
      syncQuickFindSelection();
    });
    $('quickFindClearBtn')?.addEventListener('click', () => {
      setVal('quickFindInput', '');
      $('quickFindClearBtn')?.classList.add('hidden');
      state.quickFindIdx = 0;
      renderQuickFindResults('');
      syncQuickFindSelection();
      $('quickFindInput')?.focus();
    });
    $('quickFindInput')?.addEventListener('keydown', (e) => {
      const items = [...document.querySelectorAll('#quickFindResults button[data-qf-view], #quickFindResults button[data-qf-inspect]')];
      if (!items.length) return;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        state.quickFindIdx = Math.min(items.length - 1, state.quickFindIdx + 1);
        syncQuickFindSelection();
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        state.quickFindIdx = Math.max(0, state.quickFindIdx - 1);
        syncQuickFindSelection();
      } else if (e.key === 'Enter' && state.quickFindIdx >= 0 && items[state.quickFindIdx]) {
        e.preventDefault();
        items[state.quickFindIdx].click();
      }
    });
    document.addEventListener('keydown', (e) => {
      const tag = (e.target?.tagName || '').toLowerCase();
      const inEditable = tag === 'input' || tag === 'textarea' || tag === 'select' || e.target?.isContentEditable;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        openQuickFindModal();
      } else if (e.key === '/' && !inEditable && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        openQuickFindModal();
      } else if (e.key === 'Escape') {
        $('quickFindModal')?.classList.add('hidden');
        $('cmdDetailModal')?.classList.add('hidden');
        $('ownerInspectModal')?.classList.add('hidden');
        $('authModal')?.classList.add('hidden');
        $('whitelistModal')?.classList.add('hidden');
        $('disarmModal')?.classList.add('hidden');
        closeMobileDrawer();
      }
    });

    // Collapsible Sidebar Groups
    document.querySelectorAll('[data-nav-group-toggle]').forEach((toggle) => {
      toggle.addEventListener('click', () => {
        const key = toggle.getAttribute('data-nav-group-toggle');
        const wrap = toggle.closest('.nav-group-wrap');
        if (!wrap || !key) return;
        const collapsed = getCollapsedNavGroups();
        const nextCollapsed = !wrap.classList.contains('is-collapsed');
        wrap.classList.toggle('is-collapsed', nextCollapsed);
        toggle.setAttribute('aria-expanded', nextCollapsed ? 'false' : 'true');
        if (nextCollapsed) collapsed.add(key);
        else collapsed.delete(key);
        saveCollapsedNavGroups(collapsed);
      });
    });

    const applySidebarFilter = (rawQ) => {
      const q = (rawQ || '').trim().toLowerCase();
      $('sidebarNavClearBtn')?.classList.toggle('hidden', !rawQ);

      document.querySelectorAll('#appSidebar .nav-link[data-nav]').forEach((btn) => {
        const nav = (btn.getAttribute('data-nav') || '').toLowerCase();
        const label = (btn.textContent || '').toLowerCase();
        const match = !q || label.includes(q) || nav.includes(q);
        btn.classList.toggle('hidden', !match);
      });

      document.querySelectorAll('#appSidebar .nav-group-wrap[data-nav-group]').forEach((wrap) => {
        if (!q) {
          wrap.classList.remove('hidden');
          return;
        }
        const hasVisible = Boolean(wrap.querySelector('.nav-link[data-nav]:not(.hidden)'));
        wrap.classList.toggle('hidden', !hasVisible);
        if (hasVisible) {
          wrap.classList.remove('is-collapsed');
          const toggle = wrap.querySelector('[data-nav-group-toggle]');
          if (toggle) toggle.setAttribute('aria-expanded', 'true');
        }
      });

      // Handle owner divider header if present
      document.querySelectorAll('#ownerNavGroup div.uppercase').forEach((hdr) => {
        if (!q) { hdr.classList.remove('hidden'); return; }
        const hasVisible = Boolean($('ownerNavGroup')?.querySelector('.nav-link[data-nav]:not(.hidden)'));
        hdr.classList.toggle('hidden', !hasVisible);
      });

      if (!q) applyCollapsedNavGroups();
    };

    $('sidebarNavFilter')?.addEventListener('input', (e) => applySidebarFilter(e.target.value));
    $('sidebarNavClearBtn')?.addEventListener('click', () => {
      setVal('sidebarNavFilter', '');
      applySidebarFilter('');
      $('sidebarNavFilter')?.focus();
    });
    $('sidebarNavFilter')?.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && e.target.value) {
        e.target.value = '';
        applySidebarFilter('');
      }
    });

    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && state.authenticated && state.currentGuildId && state.activeView === 'sectrack' && !state.sectrackPaused) {
        loadGuildState({ lite: true, silent: true });
      }
    });

    bindOwnerVaultEvents();
  }

  // --------------------------------------------------------------------------
  // BOT OWNER SOVEREIGN VAULT (/owner) & ENUKE SEQUENCE MANAGER
  // --------------------------------------------------------------------------
  function updateEnukePreview() {
    const gid = cleanId($('enukeGuildIdInput')?.value || $('enukeGuildSelect')?.value || '');
    const preview = $('enukeTargetPreview');
    const execBtn = $('enukeExecuteBtn');
    const canEnuke = state.ownerData?.viewer?.canEnuke !== false;
    if (!preview) return;

    if (!gid) {
      preview.className = 'p-3 rounded-xl bg-surface-container-lowest border border-outline-variant/25 font-mono text-xs text-on-surface-variant flex flex-col justify-center';
      preview.textContent = canEnuke
        ? 'Select a target server or paste a Guild ID to inspect members, channels, roles, and protection lock status.'
        : 'Enuke Seal not granted to your account. Target inspection remains read-only.';
      if (execBtn) execBtn.disabled = !canEnuke;
      return;
    }

    const guilds = state.ownerData?.guilds || [];
    const g = guilds.find((x) => x.id === gid);
    const homeProtected = Boolean(g?.isHomeProtected || (state.ownerData?.homeServers || []).includes(gid));

    if (homeProtected) {
      preview.className = 'p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/40 font-mono text-xs text-emerald-300 flex flex-col justify-center gap-1';
      preview.innerHTML = `
        <div class="font-bold uppercase tracking-wider">◆ HOME SERVER PERMANENT SHIELD ACTIVE</div>
        <div>${escHtml(g?.name || gid)} (${escHtml(gid)}) is permanently immune to Enuke.${g ? ` ${g.memberCount} members • ${g.channelsCount} ch.` : ''}</div>
      `;
      if (execBtn) execBtn.disabled = true;
      return;
    }

    if (execBtn) execBtn.disabled = !canEnuke;
    if (g) {
      preview.className = 'p-3 rounded-xl bg-error/10 border border-error/40 font-mono text-xs text-on-surface flex flex-col justify-center gap-1';
      preview.innerHTML = `
        <div class="font-bold text-error uppercase tracking-wider">TARGET ACQUIRED: ${escHtml(g.name)}</div>
        <div class="text-on-surface-variant">${escHtml(g.id)} • ${g.memberCount} members • ${g.channelsCount} channels • ${g.rolesCount} roles${g.overseerActive ? ' • Overseer Active' : ''}</div>
      `;
    } else {
      preview.className = 'p-3 rounded-xl bg-amber-500/10 border border-amber-500/40 font-mono text-xs text-amber-200 flex flex-col justify-center gap-1';
      preview.innerHTML = `
        <div class="font-bold uppercase tracking-wider">RAW TARGET ID STAGED</div>
        <div>Guild ID: ${escHtml(gid)} (bot membership &amp; protection lock verified server-side on execute)</div>
      `;
    }
  }

  function renderOwnerGuilds() {
    const grid = $('ownerGuildsGrid');
    if (!grid) return;
    const guilds = state.ownerData?.guilds || [];
    const q = state.ownerSearch.trim().toLowerCase();
    const list = guilds.filter((g) => {
      if (!q) return true;
      return `${g.name || ''} ${g.id}`.toLowerCase().includes(q);
    });

    if (!list.length) {
      grid.innerHTML = '<div class="col-span-full p-6 text-center font-mono text-xs text-on-surface-variant">No mutual servers matched your search filter.</div>';
      return;
    }

    grid.innerHTML = list
      .map((g, idx) => {
        const badges = [];
        if (g.isHomeProtected) {
          badges.push('<span class="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/35 text-[9px] font-bold uppercase">Home Shield</span>');
        }
        if (g.isSecured) {
          badges.push('<span class="px-1.5 py-0.5 rounded bg-primary-container/20 text-primary border border-primary/30 text-[9px] font-bold uppercase">Secured</span>');
        }
        if (g.overseerActive) {
          badges.push('<span class="px-1.5 py-0.5 rounded bg-violet-500/20 text-violet-300 border border-violet-500/35 text-[9px] font-bold uppercase">Overseer</span>');
        }
        const avatarHtml = g.iconUrl
          ? `<img src="${escHtml(g.iconUrl)}" alt="" class="w-10 h-10 rounded-xl object-cover shrink-0 border border-outline-variant/30" />`
          : `<div class="w-10 h-10 rounded-xl bg-surface-container flex items-center justify-center font-mono text-xs font-bold text-primary shrink-0 border border-outline-variant/30">${escHtml((g.name || 'G').slice(0, 2).toUpperCase())}</div>`;

        return `
        <div class="cmd-card ${pickAccent(idx)} rounded-xl p-4 flex flex-col justify-between gap-3" style="--i:${idx % 12}">
          <div class="space-y-2.5">
            <div class="flex items-start gap-3">
              ${avatarHtml}
              <div class="min-w-0 flex-1">
                <h4 class="text-sm font-bold text-on-surface truncate">${escHtml(g.name)}</h4>
                <div class="font-mono text-[10px] text-outline truncate">${escHtml(g.id)}</div>
              </div>
            </div>
            <div class="flex flex-wrap gap-1.5 font-mono text-[10px]">${badges.join('')}</div>
            <div class="grid grid-cols-3 gap-1.5 font-mono text-[10px] text-center bg-surface-container-lowest/80 rounded-lg p-2 border border-outline-variant/15">
              <div><div class="text-outline">MEMBERS</div><div class="text-on-surface font-bold">${g.memberCount}</div></div>
              <div><div class="text-outline">CHANS</div><div class="text-on-surface font-bold">${g.channelsCount}</div></div>
              <div><div class="text-outline">ROLES</div><div class="text-on-surface font-bold">${g.rolesCount}</div></div>
            </div>
          </div>
          <div class="flex flex-wrap gap-1.5 pt-2 border-t border-outline-variant/15 font-mono text-[10px]">
            <button type="button" data-owner-open="${escHtml(g.id)}" class="flex-1 px-2 py-1.5 rounded-lg bg-surface-container-high hover:bg-primary-container hover:text-on-primary text-primary font-bold uppercase transition-colors">Inspect</button>
            <button type="button" data-owner-fadmin="${escHtml(g.id)}" data-fadmin-active="${g.overseerActive ? '1' : '0'}" class="flex-1 px-2 py-1.5 rounded-lg ${g.overseerActive ? 'bg-violet-500/20 text-violet-300 border border-violet-500/35' : 'bg-surface-container-high text-on-surface-variant'} hover:opacity-90 font-bold uppercase">${g.overseerActive ? 'Revoke Admin' : '!fadmin'}</button>
            <button type="button" data-owner-enuke-target="${escHtml(g.id)}" ${g.isHomeProtected ? 'disabled' : ''} class="px-2 py-1.5 rounded-lg ${g.isHomeProtected ? 'opacity-40 cursor-not-allowed bg-surface-container text-outline' : 'bg-rose-500/20 text-rose-300 border border-rose-500/35 hover:bg-rose-500/30'} font-bold uppercase">Enuke</button>
            <button type="button" data-owner-leave="${escHtml(g.id)}" data-guild-name="${escHtml(g.name)}" ${g.isHomeProtected ? 'disabled' : ''} class="px-2 py-1.5 rounded-lg ${g.isHomeProtected ? 'opacity-40 cursor-not-allowed bg-surface-container text-outline' : 'bg-error-container/60 text-error hover:bg-error hover:text-on-error'} font-bold uppercase">Leave</button>
          </div>
        </div>`;
      })
      .join('');

    grid.querySelectorAll('[data-owner-open]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const gid = btn.getAttribute('data-owner-open');
        if (!gid) return;
        await switchGuild(gid);
        setView('overview');
      });
    });

    grid.querySelectorAll('[data-owner-fadmin]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const gid = btn.getAttribute('data-owner-fadmin');
        const active = btn.getAttribute('data-fadmin-active') === '1';
        try {
          const res = await api('/api/owner/actions', {
            method: 'POST',
            body: { action: active ? 'unforceadmin' : 'forceadmin', guildId: gid },
          });
          showToast(res.message || 'Overseer role updated', 'success');
          await loadOwnerVault();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });

    grid.querySelectorAll('[data-owner-enuke-target]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const gid = btn.getAttribute('data-owner-enuke-target');
        if (!gid) return;
        if ($('enukeGuildSelect')) $('enukeGuildSelect').value = gid;
        if ($('enukeGuildIdInput')) $('enukeGuildIdInput').value = gid;
        updateEnukePreview();
        $('ownerEnukeCard')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        $('enukeConfirmInput')?.focus();
      });
    });

    grid.querySelectorAll('[data-owner-leave]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const gid = btn.getAttribute('data-owner-leave');
        const gname = btn.getAttribute('data-guild-name') || gid;
        if (!window.confirm(`Force Athena to leave server "${gname}" (${gid})?`)) return;
        try {
          const res = await api('/api/owner/actions', {
            method: 'POST',
            body: { action: 'leave_guild', guildId: gid },
          });
          showToast(res.message || 'Left guild', 'info');
          await loadOwnerVault();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });
  }

  function openOwnerInspectModal(owner) {
    if (!owner) return;
    state.inspectedOwnerId = owner.id || owner.userId || '';
    const avatarEl = $('ownerInspectAvatar');
    const fallbackEl = $('ownerInspectAvatarFallback');
    const nameText = owner.displayName || owner.username || owner.id || 'Archon';
    if (avatarEl && fallbackEl) {
      if (owner.avatarUrl) {
        avatarEl.src = owner.avatarUrl;
        avatarEl.classList.remove('hidden');
        fallbackEl.classList.add('hidden');
      } else {
        avatarEl.removeAttribute('src');
        avatarEl.classList.add('hidden');
        fallbackEl.textContent = String(nameText).trim().charAt(0).toUpperCase() || 'Ω';
        fallbackEl.classList.remove('hidden');
      }
    }
    setText('ownerInspectName', nameText);
    setText('ownerInspectMeta', `@${owner.username || owner.id} • ID ${owner.id}`);
    const badgeEl = $('ownerInspectBadge');
    if (badgeEl) {
      if (owner.isPrimary) badgeEl.textContent = 'ΠΡΩΤΑΡΧΟΣ • PRIMARY OWNER';
      else if (owner.isStatic) badgeEl.textContent = 'STATIC ENV ARCHON';
      else badgeEl.textContent = 'VAULT ARCHON';
    }
    const addedDate = owner.addedAt ? new Date(owner.addedAt).toLocaleString() : (owner.isPrimary ? 'Founding Sovereign' : 'Static Config / Unknown');
    const mutual = Array.isArray(owner.mutualGuilds) ? owner.mutualGuilds : [];
    const mutualHtml = mutual.length
      ? mutual
          .map(
            (g) => `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-surface-container border border-amber-300/20 text-[11px] text-on-surface">${escHtml(g.name)}${g.isOwner ? ' <span class="text-amber-300">♛</span>' : ''}</span>`
          )
          .join('')
      : '<span class="text-outline">No cached mutual guilds found.</span>';

    setHTML(
      'ownerInspectBody',
      `
        <div class="grid grid-cols-2 gap-2.5">
          <div class="p-3 rounded-xl bg-surface-container-lowest border border-amber-300/20">
            <div class="text-[10px] text-outline uppercase">Enuke Authority Seal</div>
            <div class="mt-1 font-bold ${owner.enukeAuthorized ? 'text-rose-300' : 'text-on-surface-variant'}">
              ${owner.enukeAuthorized ? '◆ GRANTED' : '○ REVOKED / OFF'}${owner.enukeLocked ? ' (LOCKED)' : ''}
            </div>
          </div>
          <div class="p-3 rounded-xl bg-surface-container-lowest border border-amber-300/20">
            <div class="text-[10px] text-outline uppercase">Removal Protection</div>
            <div class="mt-1 font-bold ${owner.removable ? 'text-sky-300' : 'text-amber-300'}">
              ${owner.isPrimary ? 'PRIMARY PROTECTED' : (owner.isStatic ? 'STATIC ENV PROTECTED' : 'DYNAMIC / REMOVABLE')}
            </div>
          </div>
          <div class="p-3 rounded-xl bg-surface-container-lowest border border-outline-variant/25">
            <div class="text-[10px] text-outline uppercase">Inducted By</div>
            <div class="mt-1 text-on-surface break-words">${escHtml(owner.addedByName || owner.addedBy || '—')}</div>
          </div>
          <div class="p-3 rounded-xl bg-surface-container-lowest border border-outline-variant/25">
            <div class="text-[10px] text-outline uppercase">Inducted At</div>
            <div class="mt-1 text-on-surface break-words">${escHtml(addedDate)}</div>
          </div>
          <div class="p-3 rounded-xl bg-surface-container-lowest border border-outline-variant/25">
            <div class="text-[10px] text-outline uppercase">Mutual Servers</div>
            <div class="mt-1 text-primary font-bold">${Number(owner.mutualGuildsCount || mutual.length)} server(s)</div>
          </div>
          <div class="p-3 rounded-xl bg-surface-container-lowest border border-outline-variant/25">
            <div class="text-[10px] text-outline uppercase">Bot Account / Blacklist</div>
            <div class="mt-1 text-on-surface">${owner.bot ? 'Bot' : 'Human'} • <span class="${owner.isBlacklisted ? 'text-error font-bold' : 'text-emerald-300'}">${owner.isBlacklisted ? 'BLACKLISTED' : 'Clear'}</span></div>
          </div>
        </div>
        <div class="p-3 rounded-xl bg-surface-container-lowest border border-amber-300/20 space-y-1">
          <div class="text-[10px] text-amber-300/90 uppercase">Council Note / Title</div>
          <div class="text-on-surface-variant break-words">${escHtml(owner.note || 'No council title recorded.')}</div>
        </div>
        <div class="p-3 rounded-xl bg-surface-container-lowest border border-outline-variant/25 space-y-1.5">
          <div class="text-[10px] text-outline uppercase">Cached Mutual Servers (up to 12)</div>
          <div class="flex flex-wrap gap-1.5">${mutualHtml}</div>
        </div>
      `
    );
    $('ownerInspectModal')?.classList.remove('hidden');
  }

  function renderOwnerBotOwners(ov) {
    const listEl = $('ownerBotOwnersList');
    if (!listEl) return;
    const owners = Array.isArray(ov.botOwners) ? ov.botOwners : [];
    const viewer = ov.viewer || {};
    const isPrimary = Boolean(viewer.isPrimaryOwner);
    const canEnuke = viewer.canEnuke !== false;

    setText('ownerArchonCountBadge', `${owners.length} Archon${owners.length === 1 ? '' : 's'}`);
    $('ownerArchonReadOnlyBanner')?.classList.toggle('hidden', isPrimary);

    ['ownerAddUidInput', 'ownerAddNoteInput', 'ownerAddEnukeCheck', 'ownerAddBotOwnerBtn'].forEach((id) => {
      const el = $(id);
      if (el) el.disabled = !isPrimary;
    });
    const form = $('ownerAddBotOwnerForm');
    if (form) form.classList.toggle('opacity-60', !isPrimary);

    // Enuke authority visual gate
    $('ownerEnukeLockedBanner')?.classList.toggle('hidden', canEnuke);
    const enukeAllBtn = $('enukeAllBtn');
    const enukeAllConfirmBtn = $('enukeAllConfirmBtn');
    if (enukeAllBtn) enukeAllBtn.disabled = !canEnuke;
    if (enukeAllConfirmBtn) enukeAllConfirmBtn.disabled = !canEnuke;
    if (!canEnuke) $('enukeAllConfirmStrip')?.classList.add('hidden');

    if (!owners.length) {
      listEl.innerHTML = '<div class="col-span-full p-4 rounded-xl text-center font-mono text-xs text-on-surface-variant bg-surface-container-lowest border border-outline-variant/20">No Bot Owners registered.</div>';
      return;
    }

    listEl.innerHTML = owners
      .map((o) => {
        const displayName = o.displayName || o.username || o.id;
        const initial = String(displayName).trim().charAt(0).toUpperCase() || 'Ω';
        const avatarHtml = o.avatarUrl
          ? `<img src="${escHtml(o.avatarUrl)}" alt="${escHtml(displayName)}" class="w-11 h-11 rounded-full object-cover border border-amber-300/45 shrink-0 bg-surface-container-high" />`
          : `<div class="w-11 h-11 rounded-full border border-amber-300/45 bg-amber-500/15 text-amber-200 font-greek font-bold text-base flex items-center justify-center shrink-0">${escHtml(initial)}</div>`;
        const tierBadge = o.isPrimary
          ? '<span class="laurel-badge text-[9px] py-0.5 px-2">ΠΡΩΤΑΡΧΟΣ · PRIMARY</span>'
          : o.isStatic
            ? '<span class="px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-200 border border-amber-400/35 font-mono text-[9px] font-bold uppercase">STATIC ENV</span>'
            : '<span class="px-2 py-0.5 rounded-full bg-sky-500/15 text-sky-300 border border-sky-400/35 font-mono text-[9px] font-bold uppercase">VAULT ARCHON</span>';
        const enukeOn = Boolean(o.enukeAuthorized);
        const toggleDisabled = Boolean(o.enukeLocked || !isPrimary);
        const addedText = o.addedAt ? new Date(o.addedAt).toLocaleDateString() : (o.isPrimary ? 'Founding' : 'Env');
        return `
          <div class="archon-card ${o.isPrimary ? 'is-primary' : ''} rounded-xl p-4 flex flex-col gap-3">
            <div class="flex items-start justify-between gap-3">
              <div class="flex items-center gap-3 min-w-0">
                ${avatarHtml}
                <div class="min-w-0">
                  <div class="text-sm font-bold text-on-surface truncate">${escHtml(displayName)}</div>
                  <div class="font-mono text-[10px] text-outline truncate">@${escHtml(o.username || o.id)} • ${escHtml(o.id)}</div>
                  <div class="flex flex-wrap items-center gap-1.5 mt-1">${tierBadge}</div>
                </div>
              </div>
            </div>
            ${o.note ? `<div class="text-[11px] font-mono text-amber-100/90 bg-surface-container-lowest/70 border border-amber-300/15 rounded-lg px-2.5 py-1.5 break-words">${escHtml(o.note)}</div>` : ''}
            <div class="flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono text-outline border-t border-outline-variant/20 pt-2.5">
              <span class="truncate">By ${escHtml(o.addedByName || o.addedBy || '—')} • ${escHtml(addedText)} • ${Number(o.mutualGuildsCount || 0)} mutual</span>
              <div class="flex items-center gap-2 shrink-0">
                <span class="font-bold uppercase tracking-wider ${enukeOn ? 'text-rose-300' : 'text-on-surface-variant'}">${enukeOn ? 'ENUKE ON' : 'ENUKE OFF'}${o.enukeLocked ? ' 🔒' : ''}</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked="${enukeOn ? 'true' : 'false'}"
                  aria-label="Toggle Enuke Authority for ${escHtml(displayName)}"
                  data-owner-enuke-toggle="${escHtml(o.id)}"
                  data-enuke-state="${enukeOn ? '1' : '0'}"
                  class="greek-switch ${enukeOn ? 'is-on' : ''}"
                  ${toggleDisabled ? 'disabled' : ''}
                  title="${o.enukeLocked ? 'Primary Bot Owner always holds the Enuke Seal' : (!isPrimary ? 'Primary Bot Owner only' : (enukeOn ? 'Click to revoke Enuke Authority' : 'Click to grant Enuke Authority'))}"
                ></button>
              </div>
            </div>
            <div class="flex items-center justify-end gap-2">
              <button type="button" data-owner-inspect="${escHtml(o.id)}" class="px-3 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-200 border border-amber-400/35 font-mono text-[10px] font-bold uppercase tracking-wider">
                Inspect
              </button>
              ${o.removable && isPrimary
                ? `<button type="button" data-owner-remove="${escHtml(o.id)}" data-owner-name="${escHtml(displayName)}" class="px-3 py-1.5 rounded-lg bg-error/15 hover:bg-error hover:text-on-error text-rose-300 border border-error/40 font-mono text-[10px] font-bold uppercase tracking-wider">Remove</button>`
                : `<span class="px-2.5 py-1.5 rounded-lg bg-surface-container-lowest border border-outline-variant/25 font-mono text-[10px] text-outline uppercase">Protected</span>`
              }
            </div>
          </div>`;
      })
      .join('');

    listEl.querySelectorAll('[data-owner-enuke-toggle]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (btn.disabled) return;
        const uid = btn.getAttribute('data-owner-enuke-toggle');
        const wasOn = btn.getAttribute('data-enuke-state') === '1';
        const nextOn = !wasOn;
        btn.classList.toggle('is-on', nextOn);
        btn.setAttribute('aria-checked', nextOn ? 'true' : 'false');
        btn.disabled = true;
        try {
          const res = await api('/api/owner/actions', {
            method: 'POST',
            body: { action: 'bot_owner_toggle_enuke', userId: uid, enukeAuthorized: nextOn },
          });
          showToast(res.message || (nextOn ? 'Enuke Authority granted.' : 'Enuke Authority revoked.'), 'success');
          await loadOwnerVault();
        } catch (err) {
          btn.classList.toggle('is-on', wasOn);
          btn.setAttribute('aria-checked', wasOn ? 'true' : 'false');
          btn.disabled = false;
          showToast(err.message || 'Failed to update Enuke Authority.', 'error');
        }
      });
    });

    listEl.querySelectorAll('[data-owner-inspect]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const uid = btn.getAttribute('data-owner-inspect');
        const orig = btn.textContent;
        btn.disabled = true;
        btn.textContent = 'Loading...';
        try {
          const res = await api('/api/owner/actions', {
            method: 'POST',
            body: { action: 'bot_owner_inspect', userId: uid },
          });
          if (res.owner) openOwnerInspectModal(res.owner);
        } catch (err) {
          showToast(err.message || 'Failed to inspect Bot Owner.', 'error');
        } finally {
          btn.disabled = false;
          btn.textContent = orig;
        }
      });
    });

    listEl.querySelectorAll('[data-owner-remove]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const uid = btn.getAttribute('data-owner-remove');
        const name = btn.getAttribute('data-owner-name') || uid;
        if (!window.confirm(`Remove Bot Owner "${name}" (${uid}) from the Archon Council?`)) return;
        try {
          const res = await api('/api/owner/actions', {
            method: 'POST',
            body: { action: 'bot_owner_remove', userId: uid },
          });
          showToast(res.message || `Removed ${uid} from Archon Council.`, 'success');
          await loadOwnerVault();
        } catch (err) {
          showToast(err.message || 'Failed to remove Bot Owner.', 'error');
        }
      });
    });
  }

  function renderOwnerOverview(ov) {
    state.ownerData = ov;
    setText('ownerKpiGuilds', ov.guilds?.length ?? 0);
    setText('ownerKpiUsers', Number(ov.system?.totalUsers || 0).toLocaleString());
    setText('ownerKpiMemory', `${ov.system?.rssMb ?? 0} MB • ${ov.system?.cpuCount ?? '?'} CPU`);
    setText(
      'ownerKpiMongo',
      `${ov.mongoHealth?.connected ? 'Connected' : (ov.mongoHealth?.status || 'Standby')} • ${ov.system?.pingMs ?? '—'}ms`
    );

    renderOwnerBotOwners(ov);

    const sel = $('enukeGuildSelect');
    if (sel) {
      const curVal = cleanId($('enukeGuildIdInput')?.value || sel.value || '');
      sel.innerHTML =
        '<option value="">— Pick target server —</option>' +
        (ov.guilds || [])
          .map(
            (g) =>
              `<option value="${escHtml(g.id)}">${escHtml(g.name)} (${g.memberCount} members)${g.isHomeProtected ? ' [HOME PROTECTED]' : ''}</option>`
          )
          .join('');
      if (curVal && (ov.guilds || []).some((g) => g.id === curVal)) sel.value = curVal;
    }
    updateEnukePreview();
    renderOwnerGuilds();

    const bl = ov.blacklist || [];
    setHTML(
      'ownerBlacklistList',
      bl.length
        ? bl
            .map(
              (b) => `
          <div class="p-2.5 rounded-lg bg-surface-container-lowest border border-outline-variant/20 flex items-center justify-between gap-2 font-mono text-xs">
            <div class="min-w-0">
              <div class="text-on-surface font-bold truncate">${escHtml(b.displayName || b.id)}</div>
              <div class="text-[10px] text-outline truncate">${escHtml(b.id)} • ${escHtml(cleanEmojiText(b.reason || 'Blacklisted'))}</div>
            </div>
            <button type="button" data-owner-unbl="${escHtml(b.id)}" class="px-2.5 py-1 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/35 text-[10px] font-bold uppercase shrink-0">Remove</button>
          </div>`
            )
            .join('')
        : '<div class="p-3 text-center font-mono text-xs text-on-surface-variant">Global blacklist is clean.</div>'
    );
    $('ownerBlacklistList')?.querySelectorAll('[data-owner-unbl]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const uid = btn.getAttribute('data-owner-unbl');
        try {
          const res = await api('/api/owner/actions', {
            method: 'POST',
            body: { action: 'blacklist_remove', userId: uid },
          });
          showToast(res.message || 'Removed from global blacklist', 'success');
          await loadOwnerVault();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });

    const ttl = ov.ttsLock || {};
    const ttlBadge = $('ownerTtsGlobalBadge');
    if (ttlBadge) {
      ttlBadge.textContent = ttl.locked ? 'GLOBAL LOCKED' : 'UNLOCKED';
      ttlBadge.className = ttl.locked
        ? 'px-2.5 py-1 rounded-full font-mono text-[10px] font-bold uppercase bg-error-container text-on-error-container'
        : 'px-2.5 py-1 rounded-full font-mono text-[10px] font-bold uppercase bg-emerald-500/20 text-emerald-300 border border-emerald-500/40';
    }
    const ttsGuildSel = $('ownerTtsGuildSelect');
    if (ttsGuildSel) {
      const curSel = ttsGuildSel.value || '';
      ttsGuildSel.innerHTML = '<option value="">— Pick Server —</option>' + (ov.guilds || []).map((g) => `<option value="${escHtml(g.id)}">${escHtml(g.name)} (${escHtml(g.id)})</option>`).join('');
      if (curSel) ttsGuildSel.value = curSel;
    }
    const lockedGuilds = ttl.lockedGuilds || [];
    setHTML(
      'ownerTtsLockedGuildsList',
      lockedGuilds.length
        ? lockedGuilds
            .map(
              (lg) => `
                <span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-rose-500/15 text-rose-300 border border-rose-500/35">
                  <span>Locked: ${escHtml(lg.guildName || lg.guildId)}</span>
                  <button type="button" data-tts-unlock-gid="${escHtml(lg.guildId)}" class="hover:text-emerald-300 font-bold">×</button>
                </span>`
            )
            .join('')
        : '<span class="text-on-surface-variant">No per-server TTS locks active.</span>'
    );
    $('ownerTtsLockedGuildsList')?.querySelectorAll('[data-tts-unlock-gid]').forEach((b) => {
      b.addEventListener('click', async () => {
        try {
          const res = await api('/api/owner/actions', {
            method: 'POST',
            body: { action: 'tts_unlock_guild', guildId: b.dataset.ttsUnlockGid },
          });
          showToast(res.message || 'Server TTS unlocked', 'success');
          await loadOwnerVault();
        } catch (err) { showToast(err.message, 'error'); }
      });
    });

    const audit = ov.ownerAuditLog || [];
    setHTML(
      'ownerAuditList',
      audit.length
        ? audit
            .slice(0, 30)
            .map(
              (a) => `
          <div class="p-2 rounded bg-surface-container-lowest border border-outline-variant/15 space-y-0.5">
            <div class="flex items-center justify-between gap-2">
              <span class="text-primary font-bold">${escHtml(a.action || 'EVENT')}</span>
              <span class="text-[10px] text-outline">${escHtml(a.timestamp ? new Date(a.timestamp).toLocaleString() : '')}</span>
            </div>
            <div class="text-[11px] text-on-surface-variant break-words">${escHtml(cleanEmojiText(a.summary || a.target || ''))}</div>
          </div>`
            )
            .join('')
        : '<div class="text-on-surface-variant p-2">No Sovereign Vault actions logged yet.</div>'
    );
  }

  async function loadOwnerVault() {
    try {
      const st = await api('/api/owner/status');
      state.ownerStatus = st;

      const lockPanel = $('ownerLockPanel');
      const consolePanel = $('ownerConsolePanel');
      const setupForm = $('ownerSetupPasswordCard');
      const unlockForm = $('ownerUnlockCard');
      const uidGroup = $('ownerUidGroup');
      const lockBtn = $('ownerLockBtn');

      if (st.unlocked) {
        lockPanel?.classList.add('hidden');
        consolePanel?.classList.remove('hidden');
        lockBtn?.classList.remove('hidden');
        const ov = await api('/api/owner/overview');
        if (ov.ok) renderOwnerOverview(ov);
        return;
      }

      consolePanel?.classList.add('hidden');
      lockBtn?.classList.add('hidden');
      lockPanel?.classList.remove('hidden');

      if (!st.passwordConfigured) {
        unlockForm?.classList.add('hidden');
        if (st.authenticated && st.isBotOwner) {
          setupForm?.classList.remove('hidden');
          setText(
            'ownerLockStatusMsg',
            'Signed in as Root Bot Owner. Create your initial Sovereign Vault Master Password / PIN below (min 4 characters) to activate the platform.'
          );
        } else {
          setupForm?.classList.add('hidden');
          setHTML(
            'ownerLockStatusMsg',
            `<span>Vault Master Password is not initialized yet. Sign in via <strong>!weblogin</strong> as a Root Bot Owner first to initialize it.</span>
             <button type="button" id="ownerQuickLoginBtn" class="mt-2 px-3 py-1.5 rounded-lg bg-primary-container text-on-primary font-bold uppercase text-[11px] block">Open !weblogin Modal</button>`
          );
          $('ownerQuickLoginBtn')?.addEventListener('click', openAuthModal);
        }
        return;
      }

      setupForm?.classList.add('hidden');
      unlockForm?.classList.remove('hidden');
      uidGroup?.classList.toggle('hidden', Boolean(st.authenticated && st.isBotOwner));

      if (st.authenticated && st.isBotOwner) {
        setText('ownerLockStatusMsg', 'Bot Owner session verified. Enter your Sovereign Vault Master Password to unlock fleet & Enuke controls.');
      } else if (st.authenticated && !st.isBotOwner) {
        setText('ownerLockStatusMsg', 'Current web session lacks Root Bot Owner rank. Enter a Root Bot Owner Discord User ID and the Sovereign Master Password to elevate.');
      } else {
        setText('ownerLockStatusMsg', 'Vault Sealed. Enter a Root Bot Owner Discord User ID and Master Password, or sign in via !weblogin first.');
      }
    } catch (err) {
      showToast(err.message || 'Failed to query Sovereign Vault status', 'error');
    }
  }

  function bindOwnerVaultEvents() {
    $('ownerSetupPasswordCard')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const newPassword = $('ownerNewPassInput')?.value || '';
      const confirmPass = $('ownerConfirmPassInput')?.value || '';
      if (newPassword.length < 4) {
        showToast('Master password / PIN must be at least 4 characters.', 'error');
        return;
      }
      if (newPassword !== confirmPass) {
        showToast('Password confirmation does not match.', 'error');
        return;
      }
      const btn = $('ownerSetupPassBtn');
      if (btn) btn.disabled = true;
      try {
        const res = await api('/api/owner/setup-password', {
          method: 'POST',
          body: { newPassword },
        });
        setVal('ownerNewPassInput', '');
        setVal('ownerConfirmPassInput', '');
        showToast(res.message || 'Vault password initialized!', 'success');
        await loadOwnerVault();
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        if (btn) btn.disabled = false;
      }
    });

    $('ownerUnlockCard')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const password = $('ownerPassInput')?.value || '';
      const ownerId = cleanId($('ownerUidInput')?.value || '');
      if (!password) {
        showToast('Enter your Vault Master Password.', 'error');
        return;
      }
      const btn = $('ownerUnlockBtn');
      if (btn) btn.disabled = true;
      try {
        const res = await api('/api/owner/unlock', {
          method: 'POST',
          body: { password, ownerId: ownerId || undefined },
        });
        setVal('ownerPassInput', '');
        showToast(res.message || 'Sovereign Vault unlocked!', 'success');
        await initSession();
        setView('owner', false);
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        if (btn) btn.disabled = false;
      }
    });

    $('ownerLockBtn')?.addEventListener('click', async () => {
      try {
        await api('/api/owner/lock', { method: 'POST' });
        state.ownerData = null;
        showToast('Sovereign Vault sealed.', 'info');
        await loadOwnerVault();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    $('ownerRefreshBtn')?.addEventListener('click', async () => {
      await loadOwnerVault();
      showToast('Fleet matrix refreshed.', 'info');
    });

    $('ownerSyncMongoBtn')?.addEventListener('click', async () => {
      try {
        const res = await api('/api/owner/actions', { method: 'POST', body: { action: 'sync_mongo' } });
        showToast(res.message || 'MongoDB sync completed!', 'success');
        await loadOwnerVault();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    $('ownerCloudBackupBtn')?.addEventListener('click', async () => {
      try {
        const res = await api('/api/owner/actions', { method: 'POST', body: { action: 'cloud_backup' } });
        showToast(res.message || 'Cloud snapshot captured!', 'success');
        await loadOwnerVault();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    $('ownerAddBotOwnerForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (state.ownerData?.viewer?.isPrimaryOwner === false) {
        showToast('Only the Primary Bot Owner can add Bot Owners.', 'error');
        return;
      }
      const userId = cleanId($('ownerAddUidInput')?.value || '');
      const note = ($('ownerAddNoteInput')?.value || '').trim().slice(0, 120);
      const enukeAuthorized = isChecked('ownerAddEnukeCheck');
      if (!/^\d{15,22}$/.test(userId)) {
        showToast('Enter a valid Discord User ID (15–22 digits).', 'error');
        return;
      }
      const btn = $('ownerAddBotOwnerBtn');
      if (btn) btn.disabled = true;
      try {
        const res = await api('/api/owner/actions', {
          method: 'POST',
          body: { action: 'bot_owner_add', userId, note, enukeAuthorized },
        });
        setVal('ownerAddUidInput', '');
        setVal('ownerAddNoteInput', '');
        setChecked('ownerAddEnukeCheck', false);
        showToast(res.message || 'Bot Owner inducted into Archon Council!', 'success');
        await loadOwnerVault();
      } catch (err) {
        showToast(err.message || 'Failed to add Bot Owner.', 'error');
      } finally {
        if (btn) btn.disabled = state.ownerData?.viewer?.isPrimaryOwner === false;
      }
    });

    const closeOwnerInspectModal = () => $('ownerInspectModal')?.classList.add('hidden');
    $('closeOwnerInspectBtn')?.addEventListener('click', closeOwnerInspectModal);
    $('ownerInspectDoneBtn')?.addEventListener('click', closeOwnerInspectModal);
    $('ownerInspectModal')?.addEventListener('click', (e) => {
      if (e.target === $('ownerInspectModal')) closeOwnerInspectModal();
    });
    $('ownerInspectCopyIdBtn')?.addEventListener('click', () => {
      if (state.inspectedOwnerId) copyToClipboard(state.inspectedOwnerId, 'Copied Bot Owner ID');
    });

    $('enukeGuildSelect')?.addEventListener('change', (e) => {
      const val = cleanId(e.target.value || '');
      setVal('enukeGuildIdInput', val);
      updateEnukePreview();
    });
    $('enukeGuildIdInput')?.addEventListener('input', () => {
      const val = cleanId($('enukeGuildIdInput')?.value || '');
      const sel = $('enukeGuildSelect');
      if (sel && Array.from(sel.options).some((o) => o.value === val)) sel.value = val;
      updateEnukePreview();
    });

    const bindEnukeImagePicker = (fileInputId, textInputId, label) => {
      $(fileInputId)?.addEventListener('change', (e) => {
        const file = e.target?.files?.[0];
        if (!file) return;
        if (file.size > 5 * 1024 * 1024) {
          showToast(`${label} must be under 5MB.`, 'error');
          e.target.value = '';
          return;
        }
        const reader = new FileReader();
        reader.onload = () => {
          if (typeof reader.result === 'string') {
            setVal(textInputId, reader.result);
            showToast(`${label} loaded cleanly!`, 'success');
          }
        };
        reader.readAsDataURL(file);
      });
    };
    bindEnukeImagePicker('enukeServerIconFile', 'enukeServerIcon', 'Server Icon');
    bindEnukeImagePicker('enukeServerBannerFile', 'enukeServerBanner', 'Server Banner');
    $('enukeModeSelect')?.addEventListener('change', (e) => {
      if (e.target?.value === '3') {
        setChecked('enukeWipeEmojis', true);
      }
    });

    $('enukeExecuteBtn')?.addEventListener('click', async () => {
      if (state.ownerData?.viewer?.canEnuke === false) {
        showToast('Enuke Seal not granted to your Bot Owner account.', 'error');
        return;
      }
      const guildId = cleanId($('enukeGuildIdInput')?.value || $('enukeGuildSelect')?.value || '');
      const mode = Number($('enukeModeSelect')?.value || 1);
      const channelCount = Number($('enukeChannelCount')?.value ?? 15);
      const channelName = ($('enukeChannelName')?.value || 'nuked-channel').trim() || 'nuked-channel';
      const messagesPerChannel = Number($('enukeMessagesPerChannel')?.value ?? 1);
      const serverName = ($('enukeServerName')?.value || '').trim();
      const serverIcon = ($('enukeServerIcon')?.value || '').trim();
      const serverBanner = ($('enukeServerBanner')?.value || '').trim();
      const roleSpamCount = Number($('enukeRoleCount')?.value ?? 0);
      const roleSpamName = ($('enukeRoleName')?.value || 'athena-overlord').trim() || 'athena-overlord';
      const customMessage = ($('enukeCustomMessage')?.value || '').trim();
      const massNickname = ($('enukeMassNick')?.value || '').trim();
      const channelType = $('enukeChannelType')?.value || 'text';
      const memberAction = $('enukeMemberAction')?.value || 'ban';
      const webhookName = ($('enukeWebhookName')?.value || 'Athena Overlord').trim() || 'Athena Overlord';
      const mentionEveryone = isChecked('enukeMentionEveryone');
      const webhookSpam = isChecked('enukeWebhookSpam');
      const wipeAutomod = isChecked('enukeWipeAutomod');
      const wipeWebhooks = isChecked('enukeWipeWebhooks');
      const wipeInvites = isChecked('enukeWipeInvites');
      const wipeEmojis = isChecked('enukeWipeEmojis');
      const createInvite = isChecked('enukeCreateInvite');
      const leaveAfter = isChecked('enukeLeaveAfter');
      const confirmPhrase = ($('enukeConfirmInput')?.value || '').trim().toUpperCase();
      const password = $('enukePasswordInput')?.value || '';

      if (!guildId) {
        showToast('Select or enter a target Server ID first.', 'error');
        return;
      }
      const matched = (state.ownerData?.guilds || []).find((g) => g.id === guildId);
      if (matched?.isHomeProtected || (state.ownerData?.homeServers || []).includes(guildId)) {
        showToast('PROTECTED HOME SERVER: Enuke is permanently disabled for this server.', 'error');
        return;
      }
      if (confirmPhrase !== 'CONFIRM') {
        showToast('Type exact CONFIRM to authorize Enuke execution.', 'error');
        return;
      }
      if (!password) {
        showToast('Re-enter your Vault Master Password to execute Enuke.', 'error');
        return;
      }

      const targetLabel = matched ? `${matched.name} (${guildId})` : guildId;
      if (!window.confirm(`DEFCON-0 CONFIRMATION\n\nExecute ENUKE Mode ${mode} on ${targetLabel}?\nThis action permanently modifies/destroys server data as configured.`)) {
        return;
      }

      const btn = $('enukeExecuteBtn');
      const box = $('enukeResultBox');
      if (btn) {
        btn.disabled = true;
        btn.textContent = 'Executing HTTP/2 Pipeline...';
      }
      try {
        const res = await api('/api/owner/enuke', {
          method: 'POST',
          body: {
            guildId,
            mode,
            channelCount,
            channelName,
            channelType,
            memberAction,
            messagesPerChannel,
            serverName: serverName || undefined,
            serverIcon: serverIcon || undefined,
            serverBanner: serverBanner || undefined,
            roleSpamCount,
            roleSpamName,
            customMessage: customMessage || undefined,
            massNickname: massNickname || undefined,
            mentionEveryone,
            webhookSpam,
            webhookName,
            wipeAutomod,
            wipeWebhooks,
            wipeInvites,
            wipeEmojis,
            createInvite,
            leaveAfter,
            confirmPhrase,
            password,
          },
        });
        setVal('enukeConfirmInput', '');
        setVal('enukePasswordInput', '');
        const r = res.results || {};
        if (box) {
          box.classList.remove('hidden');
          const samples = Array.isArray(r.errorSamples) ? r.errorSamples : [];
          const errCount = Number(r.errors || 0);
          const secStr = ((Number(r.durationMs || 0)) / 1000).toFixed(2);
          box.innerHTML = `
            <div class="text-error font-bold uppercase">${escHtml(res.message || 'Enuke Completed')} • <span class="text-primary">${escHtml(r.transport || 'REST')}</span></div>
            <div class="text-on-surface-variant leading-relaxed">
              Ch Del: <span class="text-primary">${r.channelsDeleted ?? 0}</span> •
              Roles Del: <span class="text-primary">${r.rolesDeleted ?? 0}</span> •
              Ej/St/Sb/Wh/Inv/Ev/AM Del: <span class="text-primary">${(r.emojisDeleted || 0) + (r.soundboardDeleted || 0) + (r.webhooksDeleted || 0) + (r.invitesDeleted || 0) + (r.eventsDeleted || 0) + (r.automodDeleted || 0)}</span> (Ej:${r.emojisDeleted || 0} Sb:${r.soundboardDeleted || 0}) •
              Members (${escHtml(r.memberAction || 'ban')}): <span class="text-error">${r.membersBanned ?? 0}</span> •
              Nicks: <span class="text-primary">${r.nicknamesUpdated ?? 0}</span> •
              Roles New: <span class="text-secondary">${r.rolesCreated ?? 0}</span> •
              Ch New: <span class="text-secondary">${r.channelsCreated ?? 0}</span> •
              WH/Msgs: <span class="text-primary">${r.webhooksSpawned ?? 0}/${r.messagesSent ?? 0}</span> •
              Time: <span class="text-primary">${secStr}s (${r.opsPerSec ?? 0} ops/s)</span> •
              Errors: <span class="${errCount ? 'text-amber-300' : 'text-on-surface-variant'}">${errCount}</span>
              ${r.communityDisabled ? ' • <span class="text-emerald-300">Community Unlocked</span>' : ''}
              ${r.serverRenamed ? ' • <span class="text-emerald-300">Server Renamed</span>' : ''}
              ${r.iconUpdated ? ' • <span class="text-emerald-300">Icon Updated</span>' : ''}
              ${r.bannerUpdated ? ' • <span class="text-emerald-300">Banner Updated</span>' : ''}
              ${r.inviteUrl ? ` • Invite: <a href="${escHtml(r.inviteUrl)}" target="_blank" rel="noopener" class="text-primary underline">${escHtml(r.inviteUrl)}</a>` : ''}
              ${r.leftGuild ? ' • <span class="text-amber-300">Bot Left Guild</span>' : ''}
            </div>
            ${samples.length ? `<div class="text-amber-300 text-[11px]">Warnings: ${escHtml(samples.slice(0, 4).join(' | '))}</div>` : ''}
          `;
        }
        showToast(res.message || 'Enuke execution completed.', 'success');
        await loadOwnerVault();
      } catch (err) {
        if (box) {
          box.classList.remove('hidden');
          box.innerHTML = `<div class="text-error font-bold">${escHtml(err.message)}</div>`;
        }
        showToast(err.message, 'error');
      } finally {
        if (btn) {
          btn.disabled = false;
          btn.textContent = 'Execute Enuke Sequence';
        }
        updateEnukePreview();
      }
    });

    // ---- WIPE ALL SERVERS button ----
    $('enukeAllBtn')?.addEventListener('click', () => {
      if (state.ownerData?.viewer?.canEnuke === false) {
        showToast('Enuke Seal not granted to your Bot Owner account.', 'error');
        return;
      }
      const strip = $('enukeAllConfirmStrip');
      if (strip) strip.classList.toggle('hidden');
    });

    $('enukeAllConfirmBtn')?.addEventListener('click', async () => {
      if (state.ownerData?.viewer?.canEnuke === false) {
        showToast('Enuke Seal not granted to your Bot Owner account.', 'error');
        return;
      }
      const confirmPhrase = ($('enukeAllConfirmInput')?.value || '').trim().toUpperCase();
      const password = $('enukeAllPasswordInput')?.value || '';
      if (confirmPhrase !== 'CONFIRM') {
        showToast('Type exact CONFIRM to authorize Wipe-All.', 'error');
        return;
      }
      if (!password) {
        showToast('Re-enter Vault Master Password.', 'error');
        return;
      }
      const nonHome = (state.ownerData?.guilds || []).filter(
        (g) => !g.isHomeProtected && !(state.ownerData?.homeServers || []).includes(g.id)
      );
      if (!window.confirm(
        `DEFCON-0 WIPE-ALL CONFIRMATION\n\nThis will nuke ${nonHome.length} server(s).\nThis action is IRREVERSIBLE. Continue?`
      )) return;

      const btn = $('enukeAllConfirmBtn');
      const box = $('enukeResultBox');
      if (btn) { btn.disabled = true; btn.textContent = 'Wiping All...'; }
      try {
        const mode = Number($('enukeModeSelect')?.value || 1);
        const channelCount = Number($('enukeChannelCount')?.value ?? 10);
        const channelName = ($('enukeChannelName')?.value || 'nuked-channel').trim() || 'nuked-channel';
        const messagesPerChannel = Number($('enukeMessagesPerChannel')?.value ?? 1);
        const mentionEveryone = isChecked('enukeMentionEveryone');
        const webhookSpam = isChecked('enukeWebhookSpam');
        const leaveAfter = isChecked('enukeLeaveAfter');

        const res = await api('/api/owner/enuke-all', {
          method: 'POST',
          body: { confirmPhrase, password, mode, channelCount, channelName,
                  messagesPerChannel, mentionEveryone, webhookSpam, leaveAfter },
        });
        setVal('enukeAllConfirmInput', '');
        setVal('enukeAllPasswordInput', '');
        const summaries = Array.isArray(res.summaries) ? res.summaries : [];
        const okList = summaries.filter((s) => s.ok);
        const failList = summaries.filter((s) => !s.ok);
        if (box) {
          box.classList.remove('hidden');
          box.innerHTML = `
            <div class="text-error font-bold uppercase">${escHtml(res.message || 'Wipe-All Complete')}</div>
            ${okList.map((s) => {
              const r = s.results || {};
              return `<div class="text-emerald-300">✔ ${escHtml(s.guildName)} — Ch Del:${r.channelsDeleted ?? 0} Banned:${r.membersBanned ?? 0} ChNew:${r.channelsCreated ?? 0} ${((r.durationMs || 0) / 1000).toFixed(1)}s</div>`;
            }).join('')}
            ${failList.map((s) => `<div class="text-error">✘ ${escHtml(s.guildName)} — ${escHtml(s.error || 'Error')}</div>`).join('')}
          `;
        }
        $('enukeAllConfirmStrip')?.classList.add('hidden');
        showToast(res.message || 'Wipe-All complete.', 'success');
        await loadOwnerVault();
      } catch (err) {
        if (box) {
          box.classList.remove('hidden');
          box.innerHTML = `<div class="text-error font-bold">${escHtml(err.message)}</div>`;
        }
        showToast(err.message, 'error');
      } finally {
        if (btn) { btn.disabled = false; btn.textContent = 'LAUNCH WIPE-ALL'; }
      }
    });

    $('ownerGuildsSearch')?.addEventListener('input', (e) => {
      state.ownerSearch = e.target.value || '';
      renderOwnerGuilds();
    });

    $('ownerBlAddBtn')?.addEventListener('click', async () => {
      const userId = cleanId($('ownerBlUserId')?.value || '');
      const reason = ($('ownerBlReason')?.value || '').trim() || 'Globally blacklisted via Sovereign Vault';
      if (!userId) {
        showToast('Enter a valid Discord User ID.', 'error');
        return;
      }
      try {
        const res = await api('/api/owner/actions', {
          method: 'POST',
          body: { action: 'blacklist_add', userId, reason },
        });
        setVal('ownerBlUserId', '');
        setVal('ownerBlReason', '');
        showToast(res.message || 'User globally blacklisted.', 'success');
        await loadOwnerVault();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    $('ownerRotateSaveBtn')?.addEventListener('click', async () => {
      const currentPassword = $('ownerRotateCurPass')?.value || '';
      const newPassword = $('ownerRotateNewPass')?.value || '';
      if (!currentPassword || newPassword.length < 4) {
        showToast('Enter current password and a new password / PIN (min 4 chars).', 'error');
        return;
      }
      try {
        const res = await api('/api/owner/setup-password', {
          method: 'POST',
          body: { currentPassword, newPassword },
        });
        setVal('ownerRotateCurPass', '');
        setVal('ownerRotateNewPass', '');
        showToast(res.message || 'Master password updated!', 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    const runOwnerTtsAction = async (payload) => {
      try {
        const res = await api('/api/owner/actions', { method: 'POST', body: payload });
        showToast(res.message || 'TTS lock policy updated', 'success');
        await loadOwnerVault();
      } catch (err) { showToast(err.message, 'error'); }
    };
    $('ownerTtsGlobalLockBtn')?.addEventListener('click', () =>
      runOwnerTtsAction({ action: 'tts_lock_global', reason: $('ownerTtsReasonInput')?.value || '' })
    );
    $('ownerTtsGlobalUnlockBtn')?.addEventListener('click', () =>
      runOwnerTtsAction({ action: 'tts_unlock_global' })
    );
    $('ownerTtsGuildLockBtn')?.addEventListener('click', () =>
      runOwnerTtsAction({ action: 'tts_lock_guild', guildId: $('ownerTtsGuildSelect')?.value || '', reason: $('ownerTtsReasonInput')?.value || '' })
    );
    $('ownerTtsGuildUnlockBtn')?.addEventListener('click', () =>
      runOwnerTtsAction({ action: 'tts_unlock_guild', guildId: $('ownerTtsGuildSelect')?.value || '' })
    );
    $('ownerTtsUserGrantBtn')?.addEventListener('click', () =>
      runOwnerTtsAction({ action: 'tts_grant_user', userId: $('ownerTtsUserInput')?.value || '' })
    );
    $('ownerTtsUserRevokeBtn')?.addEventListener('click', () =>
      runOwnerTtsAction({ action: 'tts_revoke_user', userId: $('ownerTtsUserInput')?.value || '' })
    );
    $('ownerTtsClearAllBtn')?.addEventListener('click', () =>
      runOwnerTtsAction({ action: 'tts_clear_exceptions' })
    );
  }

  // --------------------------------------------------------------------------
  // BOOTSTRAP
  // --------------------------------------------------------------------------
  document.addEventListener('DOMContentLoaded', async () => {
    initThemeSystem();
    applyCollapsedNavGroups();
    initDrawerControls();
    bindTimelineAndMatrix();
    bindCommandArmoryEvents();
    bindAllHybridPairs();
    bindAllEvents();
    initParticles();
    await Promise.all([loadPublicShowcase(), loadPublicCommands(false), initSession()]);
    renderRecentViewsBar();
  });
})();
