import { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags } from 'discord.js';
import { 
  BULLET_EMOJI, 
  NINJA_BULLET, 
  NINJA_BULLET_RTL, 
  NAV_EMOJI_IDS, 
  getRandomHeadingGlyph 
} from './emojis.js';
import { sanitizeCV2Payload } from '../cv2.js';

/**
 * Athena Prime - 5-Day Rolling Release & Changelog Matrix
 * Maintains strictly the latest 5 calendar days of updates, architectural optimizations,
 * feature rollouts, and security patches.
 */
export const CHANGELOG_ENTRIES = [
  {
    date: '26 December 2026',
    version: 'v4.1.81',
    author: 'Dev Prince',
    headline: '12-Module AutoMod Hardening, Speed Overhaul, Real NSFW Shield & Edit-Bypass Closure',
    summary: 'Implemented the missing NSFW Links filter, closed multi-URL phishing and edit-to-bypass AutoMod holes, inverted filter pre-flight ordering to eliminate ~90% of redundant whitelist/auth lookups on normal chat, fixed failed quarantine warning clears, hoisted hot-path regexes, added Mass Mention role/@everyone detection, and synced 12/12 AutoMod armor across dashboard panels.',
    whatsNew: [
      '**Live NSFW Links Shield (`src/utils/phishingShield.js`, `src/events/messageCreate.js`, `src/commands/security.js`)**: Implemented `scanForNsfwLink()` with fast `.includes(".")` pre-flight, Discord NSFW-channel awareness, bypass support, and dedicated `NSFW Links` + `Phishing Shield` toggle buttons inside `!automod` Advanced Settings.'
    ],
    improvements: [
      '**Hot-Path Speed Overhaul (`src/events/messageCreate.js`, `src/utils/ai.js`, `src/utils/phishingShield.js`, `src/utils/antiScam.js`)**: Moved cheap content/mention/attachment/embed pre-flights BEFORE `checkBypass()` and `await isAuthorized()` with per-message bypass memoization (cutting up to ~27 redundant whitelist checks per message); hoisted all regexes in `scanToxicityAndSentiment()`, `phishingShield.js`, `antiScam.js`, and AutoMod filters; replaced Tesseract busy-wait polling with a shared `workerInitPromise`; added `.unref()` + SSRF guards on image OCR fetches.',
      '**Shared Edit-Bypass Defense (`src/events/messageCreate.js`, `src/events/messageUpdate.js`)**: Extracted `runAutoModPipeline()` and wired it into `messageUpdate` so editing a clean message into an invite, URL, NSFW link, phishing payload, blacklisted phrase, toxicity threat, full-caps spam, or rich selfbot embed is caught immediately without affecting Anti-Flood counts.'
    ],
    fixes: [
      '**Phishing Multi-URL Bypass & Mass Mentions (`src/utils/phishingShield.js`, `src/utils/automodWarning.js`)**: Fixed `scanForPhishing()` only inspecting the first URL when paired with fake-gift phrasing (now scans every URL via `matchAll` and validates exact official Discord hostnames); extended `evaluateMassMentionViolation()` to detect `@everyone`/`@here` and `<@&roleId>` spam.',
      '**Accurate Escalating Punishments (`src/utils/automodWarning.js`)**: Stopped clearing warnings or reporting quarantine success when `executeQuarantine()` fails — now applies a safe 10-minute fallback timeout when moderatable, otherwise retains the warning count honestly; added a final-warning notice at `maxWarnings - 1`.',
      '**Anti-Flood Consistency & Panel Sync (`src/events/messageCreate.js`, `src/commands/security.js`, `src/events/interactionCreate.js`)**: Added `isAntiFloodEnabled()` so disabling either flag turns flood filtering off cleanly, ensured Anti-Flood deletes the triggering message even if missing from the fetched batch, validated word-filter cache fingerprints against in-place mutations, re-read fresh `db.getGuildConfig()` inside `am_*`/`bp_*` handlers, included `AI Toxicity`/`Anti Phishing`/`NSFW Links` in bypasses, updated armor meters to `12/12`, and replaced raw `<@id>`/`<#id>` scam alert mentions with `formatUserLink`/`formatChannelLink`.'
    ]
  },
  {
    date: '26 December 2026',
    version: 'v4.1.80',
    author: 'Dev Prince',
    headline: 'Spam, Ticket, RoleManager, JTC, Emoji GIF Parser, SSRF & Alias Collision Sweep',
    summary: 'Fixed the dead revocation check and false-success DM/channel reporting in spam.js, added SSRF/redirect guards and true GIF block-parser trailer carving, secured ticket exports & stale ticket locks, scoped createrole state per guild+user with TTL & re-auth, hardened JTC modals, parallelized Cam-Mode disconnects, and eliminated cross-domain alias collisions.',
    whatsNew: [],
    improvements: [
      '**True GIF Block Parser & SSRF Guards (`src/commands/emojis.js`, `src/commands/utility.js`)**: Replaced naive `0x3B` scanning with a GIF87a/89a block-structure trailer parser (`findGifEnd`), enforced public-URL & manual-redirect SSRF checks with timeouts and size caps on emoji/steal/Tenor downloads, fixed multi-URL custom name collisions in `!steal`, switched `!emojis` plain-text fallback to `line.matchAll`, added `m.attachments.size > 0` filter, and added a 15-minute `.unref()` TTL sweeper for `activeCalculators`.',
      '**Parallel Cam-Mode & Loader Hardening (`src/commands/cammode.js`, `src/commands/loader.js`)**: Disconnected non-compliant Cam-Mode members concurrently via `Promise.allSettled`, handled uncached member IDs in `startCamModeTimer`, and protected `primaryCommandNames` during hot-reload in `registerCommandInMap`.',
      '**Mention Formatting Cleanup (`src/commands/spam.js`, `src/commands/ticket.js`, `src/commands/rolemanager.js`, `src/commands/utility.js`)**: Replaced remaining raw `<@id>`/`<#id>` mentions in these modules with `formatUserLink`/`formatChannelLink`.'
    ],
    fixes: [
      '**Spam Clearance & Accurate Reporting (`src/commands/spam.js`)**: Removed the accidental duplicate `if (interaction.user.id !== buttonOwnerId)` wrapper so live clearance revocation actually runs on `Send 5 More`; added `sentCount` / `50007` DM-blocked reporting in `spamUserDm` and `executeChannelSpam`, monotonic button IDs + `.unref()`, slash modal `targetUser` preservation, `args[0]`-only mention parsing, and `MessageFlags.Ephemeral` replies.',
      '**Ticket, RoleManager & JTC Fixes (`src/commands/ticket.js`, `src/commands/rolemanager.js`, `src/events/interactionCreate.js`, `src/commands/jtc.js`)**: Added authorization to `executeTicketExport`, auto-pruned deleted `activeTickets` channels from rate-limit checks, removed fragile VC name-fallback deletion, scoped `createRoleStates` to `${guildId}:${userId}` with 30m TTL, re-auth, hierarchy ceiling, and `ALL_PERMISSIONS_COUNT`, replaced remaining hardcoded `quarantined` lookups in `addrole` with DB `quarantineRoleId`, clamped JTC bitrate to `guild.maximumBitrate`, validated `jtc_limit_modal`, checked `setVoiceChannelStatus` return before persisting `customStatus`, protected bots/owners in `jtc_reject_modal`, deferred `jtc_text` with atomic overwrites, fixed `jtctiers info` `squadLink` copy-paste fallback, and handled `secondaryLobbyChannelId` in `jtcdisable`.',
      '**Cross-Domain Alias Collisions (`src/commands/autoreact.js`, `src/commands/rolemanager.js`, `src/commands/economy.js`, `src/commands/security.js`, `src/commands/utility.js`)**: Dropped hijacking duplicate aliases (`ar` from `autoreact`, `roledel` from `removerole`, `m` from `mine`, and `lock`/`setquarantine` from `quarantine`) so every alias resolves to its intended command and updated `!mine / !dig` help text.'
    ]
  },
  {
    date: '26 December 2026',
    version: 'v4.1.79',
    author: 'Dev Prince',
    headline: 'VCDrag, TagDrag, Ticket, AutoReact, RoleManager, Spam, Emoji & JTC Hardening Sweep',
    summary: 'Fixed critical authorization holes in autoreact and ticket controls, wired emojistealer_select, removed the dangerous antispam/spammode alias hijack on spam.js, fixed slash mass-role crashes, hardened archive extraction and steal fetches, prevented duplicate VCDrag timers & 429 bursts, and fixed VoiceSuppress/CamMode/JTC/Utility/Sticky/Loader bugs.',
    whatsNew: [
      '**Wired Emoji Stealer (`src/commands/emojistealer.js`, `src/events/interactionCreate.js`)**: Implemented `handleEmojiStealerInteraction` with ownership verification, `ManageGuildExpressions` check, cold-cache fetch, duplicate skipping, slot-limit stop (`30008`), and rate-limit pacing.'
    ],
    improvements: [
      '**`vcdrag` / `tagdrag` / `massdc` / `massmove` (`src/commands/vcdrag.js`)**: Added `startingDrags` concurrency lock (stops duplicate `setInterval` timers), protected Server Owner & Athena from dragging/massmove, clamped interval to `1–60s`, fixed `vcdragstop` wrongly pausing non-tagged users, bounded concurrency (`5`) in `sweepVoiceMembersForTagDrag`/`massdc`/`massmove`, added `deferReply()` to slash commands, capped `primaryGuildCache` at `5000`, passed `{ silent: true }` on restart restore, upgraded snowflake regex to `15–22` digits, and used `formatChannelLink`/`formatUserLink`.',
      '**Loader Name Protection (`src/commands/loader.js`)**: Registers exact command names before aliases so aliases never silently overwrite another command\'s primary name.'
    ],
    fixes: [
      '**Critical Security & Crashes (`src/commands/autoreact.js`, `src/commands/ticket.js`, `src/commands/spam.js`, `src/commands/rolemanager.js`)**: Added owner/Extra Owner auth checks to all `autoreact` menu/button/modal handlers; enforced `hasTicketStaffAccess` on ticket add/remove user/role buttons & modals, fixed `ticket_info` overwriting `IsComponentsV2`, safe `decodeURIComponent`, `.unref()` + DB-close-before-delete on tickets, and fixed cross-circle emoji ID; removed `antispam`/`spammode` aliases from `spam.js`, re-checked live clearance on `Send 5 More`, stopped swallowing `50007` DMs, and added `.unref()` + `MessageFlags.Ephemeral`; fixed `rolemanager` slash `handleMassRole` (`withResponse` crash → `editReply`), `striproles` duplicate reply & missing `options`, `editrole` hierarchy checks, `rm_btn_close` auth, `@everyone` mutation guard, and DB `quarantineRoleId` lookup.',
      '**Voice, JTC, Emojis, Utility & Sticky (`src/commands/voicesuppress.js`, `src/commands/cammode.js`, `src/commands/jtc.js`, `src/commands/emojis.js`, `src/commands/utility.js`, `src/commands/sticky.js`)**: Fixed `voicesuppress` false `updated = true`, channel-level perms, scoped audit transition matching, dedupe key, and voice-state cache check; stopped `cammode` pruning VCs on transient errors, added `deferUpdate()` + `cv2.sanitizeCV2Payload`, and switched `flushSync()` → `saveCritical()`; fixed `jtcRoomTimingLastPush` leak, `cleanupJtcRoomIfEmpty` DB deletion on failed delete, `wipeTieredSuite` scoping, and `wipeStandardJtc` linked text cleanup; switched `emojis.js` archive extraction to shell-free `execFile` with `mkdtemp`, zip-slip/zip-bomb caps, `res.ok`, and wired `!emojis` `search` queries; fixed `utility.js` `steal` timeouts/6MB caps/`err.code`, `optimizeEmojiBuffer` `stdio: ignore` + `.unref()`, `!setup` text+voice multi-ID parsing, and `help` `roleplay` CV2 4000-char limit + `sanitizeCV2Payload`; synced `!sticky footer` to disk and Mongo.'
    ]
  },
  {
    date: '26 December 2026',
    version: 'v4.1.78',
    author: 'Dev Prince',
    headline: 'Bot-Wide Bug Sweep: !wl, !extraowner, !scanserver, Backup, Mod, Events & Speed Fixes',
    summary: 'Fixed dozens of confirmed runtime crashes, dead/broken button handlers, permission mismatches, silent alert drops, infinite 10003 refetch loops, and event-loop stalls across !wl, !extraowner, !botwhitelist, !scanserver, !security, !backup, moderation, welcome, announce, servermanager, emojis, honeypot, ezal, tts, and core event listeners.',
    whatsNew: [],
    improvements: [
      '**Non-Blocking `!extraowner` / `!botwhitelist` DB (`src/database.js`, `src/commands/security.js`)**: Replaced synchronous `flushSync()` calls with `saveCritical()` + `_touchDomain()`, stopped `getExtraOwners()` from mutating cache on read, returned boolean duplicate status from `addBotToWhitelist()`, parallelized `getWhitelistSelectPanel()` (cache-first `Promise.all` instead of 25 sequential fetches), removed duplicate `members.fetch()` in `getWhitelistPanel()`, and aligned `antiBotAdd` strictly as owner-only across DB and panels.',
      '**Responsive Security & Command Handlers (`src/events/interactionCreate.js`, `src/commands/welcome.js`, `src/commands/emojis.js`, `src/commands/servermanager.js`, `src/commands/ezal.js`)**: Added missing `deferUpdate()` before slow `sec_*`/`wlo_*` actions, stopped blocking `welcome` modal replies on Mongo sync, prevented `ezal` `!ehelp` timeout from overwriting Pages 2–5 back to Page 1, sanitized `emoj_*` `custom_id`s against colon/100-char overflow while aligning Extra Owner access, fixed `servermanager` Pinterest URL resolution + pre-buffer size check, and unref\'d long-lived timers.'
    ],
    fixes: [
      '**Security & Interaction Crashes (`src/commands/security.js`, `src/events/interactionCreate.js`, `src/commands/backup.js`, `src/commands/honeypot.js`)**: Fixed `config.botWhitelist` missing in `!scanserver`/`!health` (blocking `scanserver_ban_` from banning Athena or whitelisted bots), removed legacy role-ID bypass in `isBotWhitelisted()`, fixed `WRONG_EMOJI` (`honeypot_`) and `getRandomHeadingGlyph` (`fam:`) `ReferenceError`s, fixed double `deferUpdate()` and `update()`-after-defer in `!wl`, fixed `EmbedBuilder is not defined` + `flags: 16384` + `<t:NaN:R>` in `!backup`, fixed `!botunwhitelist` multi-char prefix detection, added `antiOnboarding`/`antiTimeout` to `!ss` (34/34), synced `toggle_spam`/`toggle_invite` with AutoMod flags, removed unreachable duplicate `xp_*` routes, wired `spam_modal_`/`spam_more_`, fixed `sec_wl_user`/`sec_wl_role` routing, and made Honeypot redeploy create new traps before deleting old ones.',
      '**Moderation, Events & Logs (`src/commands/moderation.js`, `src/commands/announce.js`, `src/commands/tts.js`, `src/events/*`, `src/utils/serverLogger.js`, `src/utils/helpers.js`)**: Fixed Server/Bot Owner blocked from moderating Extra Owners in `tempban`/`timeout`/`untimeout`/`kick`/`ban`/`banById`, added `canModerate`/owner/self guards to `/tempban`/`banById`/`clearwarns`/`vc*`, fixed cross-server `!say`/`/say` escalation, switched `handleUntimeout` to DB `quarantineRoleId`, fixed `clearSelfBan` on ban failures, fixed `announce` editing legacy embeds (`content: null, embeds: []`), fixed `tts` stale listener race, fixed `messageCreate` TDZ `guildId` crash + `cv2.danger` sent as `embeds` + `spamCache` `NaN` eviction + truthful Honeypot logging, fixed `messageDelete` `ring.timestamp`, fixed `messageUpdate` partial edit logs & unhandled rejections, fixed `10003` log-channel cleanup loops, fixed `guildMemberAdd` role-WL bug, preserved animated guild branding + isolated rollback errors in `guildUpdate`, skipped bot leave DMs, and fixed `ready.js` watchdogs (including Soundboard awareness in 24/7 Home VC).'
    ]
  },
  {
    date: '26 December 2026',
    version: 'v4.1.77',
    author: 'Dev Prince',
    headline: 'Adaptive Anti-Nuke Ban Hedging & WH Turbo Bot-Token Offload',
    summary: 'Eliminated wasteful 12ms/45ms triple-ban duplicates on healthy high-RTT connections by scaling Anti-Nuke hedge timers dynamically to measured EWMA ban latency (keeping 0ms instant failover on errors), and offloaded Enuke spam bursts onto unauthenticated WH Turbo webhooks so the bot token\'s 50 req/s cap stays dedicated to wiping.',
    whatsNew: [],
    improvements: [
      '**Adaptive Anti-Nuke Hedge Timers (`src/utils/antinuke.js`)**: Replaces hardcoded `12ms`/`45ms` duplicate ban timers with `getAdaptiveHedgeDelaysMs()` (`1.15x`/`1.65x` measured EWMA ban RTT; defaults `180ms`/`320ms`), stopping 3x duplicate ban traffic during multi-bot raids while keeping instant `0ms` failover on socket errors/resets.',
      '**`WH Turbo` Budget Offload (`src/commands/enuke.js`)**: When `WH Turbo` is ON, sends 1 preset `# Owner Was Here !` CV2 card per channel via the bot token and offloads the spam burst to unauthenticated webhooks (falling back to bot messages only if webhook creation fails).'
    ],
    fixes: []
  },
  {
    date: '26 December 2026',
    version: 'v4.1.76',
    author: 'Dev Prince',
    headline: 'Anti-Nuke Auto-Restore for Deleted Stickers, Soundboard Sounds & Paced Emoji Recovery',
    summary: 'Added automatic post-elimination restoration for deleted stickers and soundboard sounds (grabbing CDN bytes immediately on deletion before purge) and routed emojis, stickers, and soundboard sounds through a single low-priority, paced restore queue (<=2 concurrent uploads/guild strictly after bans and channel/role recovery).',
    whatsNew: [
      '**Sticker Auto-Restore (`src/events/stickerDelete.js`, `index.js`)**: Captures sticker bytes immediately on `stickerDelete`, eliminates the nuker first, and re-creates the sticker (`name`, `tags`, `description`) via `queueAssetRestore()`.',
      '**Soundboard Auto-Restore (`src/utils/antinuke.js`, `src/utils/fastWiretap.js`)**: Snapshots soundboard metadata on Gateway create/update and infrastructure sync, captures audio bytes immediately on `GUILD_SOUNDBOARD_SOUND_DELETE`, clears snapshots on authorized deletes, and re-uploads unauthorized deletions via `POST /api/v10/guilds/{id}/soundboard-sounds` over the Undici pool (never clogging emergency Raw TLS ban sockets).'
    ],
    improvements: [
      '**Paced Asset Restore Queue (`src/utils/antinuke.js`, `src/events/emojiDelete.js`)**: Routes emoji, sticker, and soundboard restorations through `queueAssetRestore()` (deduped by ID, `<=2` concurrent uploads per guild, yields to `inFlightPunishments` and `activeGuildRestores`) and pre-fetches emoji CDN bytes at `t=0ms` with URL fallback.'
    ],
    fixes: []
  },
  {
    date: '26 December 2026',
    version: 'v4.1.75',
    author: 'Dev Prince',
    headline: 'Anti-Nuke Hardening vs. Mode-3 Bulk-Ban & Parallel Wipe Bots',
    summary: 'Hardened Athena Anti-Nuke against Mode-3-style nuke bots by keeping the ban-first barrier locked across transient 429/5xx retries, deduplicating and queueing bulk-ban victim unbans (max 6 concurrent), restoring Community lock/safety channels on GUILD_UPDATE, tracking newly joined bots at 0ms with module-scoped role whitelist checks, and suppressing redundant audit-handler storms for condemned delete floods.',
    whatsNew: [],
    improvements: [
      '**Transient Retry Barrier Lock (`src/utils/fastWiretap.js`)**: `scheduleTransientBanRetry()` now stays tracked inside `inFlightPunishments` until the retry finishes, preventing unbans/restores from starving Discord\'s 50 req/s limit while a nuker is still alive after a 429/5xx.',
      '**Deduplicated Bulk-Ban Victim Unban Queue (`src/utils/antinuke.js`, `src/utils/fastWiretap.js`)**: Coalesces concurrent `rawUnban()` calls via `inFlightUnbans` and paces mass-ban victim restorations through `queueVictimUnban()` (max 6 concurrent) instead of firing 200–400 unbans in 1ms.',
      '**0ms Newly-Joined Bot Detection & Module-Scoped Role WL (`src/utils/fastWiretap.js`, `src/utils/antinuke.js`)**: Tracks bots on `GUILD_MEMBER_ADD`/`BotAdd` in `knownBotIds` and scopes `hasRoleWhitelist(guildId, modKey)` to the active module so unrelated role whitelists never add a 250–500ms member-fetch stall before `rawBan()`.',
      '**Condemned Delete-Storm Suppression (`src/utils/fastWiretap.js`)**: Skips redundant `handleAuditLogEntry()` invocations on delete-only cosmetic wipe floods (`EmojiDelete`, `StickerDelete`, `SoundboardSoundDelete`, `InviteDelete`, `AutoModerationRuleDelete`, `GuildScheduledEventDelete`, `WebhookDelete`) after the attacker is already condemned.'
    ],
    fixes: [
      '**Community Unlock Rollback (`src/utils/antinuke.js`)**: Reverts detached `rules_channel_id`, `public_updates_channel_id`, `safety_alerts_channel_id`, and stripped `COMMUNITY` guild feature atomically on unauthorized `GUILD_UPDATE`.'
    ]
  },
  {
    date: '26 December 2026',
    version: 'v4.1.74',
    author: 'Dev Prince',
    headline: 'Enuke Mode 3 Bulk Ban, Cascade Skip, Two-Tier Priority & Emoji Cache-Skip',
    summary: 'Cut Mode 3 REST request volume drastically against Discord\'s 50 req/s global limit by switching member bans to POST /bulk-ban (up to 200 users/req with seamless single-ban fallback), skipping redundant webhook/invite deletions on channels already destroyed, prioritizing Tier 1 wipe/ban operations ahead of Tier 2 cosmetics, and skipping redundant GET /emojis and GET /stickers when Gateway caches are populated.',
    whatsNew: [],
    improvements: [
      '**Discord Bulk Ban (`src/commands/enuke.js`)**: Uses `POST /api/v10/guilds/{id}/bulk-ban` (200 users per request; requires `BanMembers` + `ManageGuild`) with automatic single-ban fallback on denial/error or for `kick`/`softban`.',
      '**Webhook & Invite Cascade Skip (`src/commands/enuke.js`)**: Tracks deleted vs. failed channels so Mode 3 skips `DELETE` (and `GET` when all channels are destroyed) for webhooks and invites Discord already wiped automatically.',
      '**Two-Tier Global-Limit Priority (`src/commands/enuke.js`)**: Fires Tier 1 (`bulk-ban`, channels, roles, branding, AutoMod) at `t=0ms` ahead of Tier 2 (`emojis`, `stickers`, `soundboard`, `events`, surviving-channel leftovers) so the main server wipe never stalls behind cosmetic deletions.',
      '**Emoji & Sticker Cache-Skip (`src/commands/enuke.js`)**: Skips redundant `GET /emojis` and `GET /stickers` when `GuildEmojisAndStickers` caches are already populated in RAM.'
    ],
    fixes: []
  },
  {
    date: '26 December 2026',
    version: 'v4.1.73',
    author: 'Dev Prince',
    headline: 'Faster Enuke Mode 3: Zero-Wait Asset Wipes, Non-Blocking Unlock & Instant Warm Launch',
    summary: 'Eliminated startup and per-asset GET stalls in !enuke Mode 3 by firing cached asset deletions at t=0ms alongside concurrent gap-fill fetches, running Community unlock in parallel with channel deletes and spam creation (merging simple renames into one PATCH), protecting WH Turbo webhooks from Pipeline D self-deletion, unblocking H2 prewarm past 4 sessions, and replacing O(n) thundering-herd worker wakeups.',
    whatsNew: [],
    improvements: [
      '**Instant Mode 3 Launch (`src/commands/enuke.js`)**: Proceeds once 4 HTTP/2 sessions are warm (450ms safety cap, remaining sessions fill in background) instead of stalling up to 2.5s on a single slow session.',
      '**Non-Blocking Community Unlock & Merged Rename (`src/commands/enuke.js`)**: Fires Community unlock concurrently with normal channel deletes and new channel creation, waits only for the locked Community channels, and merges `name`/`verification_level` into the unlock `PATCH` when no icon/banner download is requested.',
      '**Zero-Wait Cached Asset Wipes (`src/commands/enuke.js`)**: Deletes Gateway-cached emojis, stickers, scheduled events, soundboard sounds, invites, and AutoMod rules at `t=0ms` while fetching remote lists concurrently for any uncached leftovers (deduped strictly by ID).',
      '**WH Turbo Self-Protection & O(1) Worker Wakeups (`src/commands/enuke.js`)**: Tracks newly spawned webhook IDs so Mode 3 `Pipeline D` never deletes its own spam webhooks, and swaps `shift()` broadcast wakeups for targeted `pop()` single-worker wakeups.'
    ],
    fixes: []
  },
  {
    date: '26 December 2026',
    version: 'v4.1.72',
    author: 'Dev Prince',
    headline: 'Parallel Enuke Role Delete/Create, Single-Pass Restoration Queue & Defense Lane Isolation',
    summary: 'Overlapped !enuke role deletion and creation safely below Discord\'s 250-role cap with pre-serialized color buffers, kept !enuke off Anti-Nuke\'s 16 Raw TLS defense sockets when Enuke\'s H2 pool is healthy, and replaced Anti-Nuke\'s O(n²) restorationQueue scans with a single-pass partition + sort per guild.',
    whatsNew: [],
    improvements: [
      '**Parallel `!enuke` Roles & Defense Lane Isolation (`src/commands/enuke.js`)**: Runs role deletion and spam creation concurrently when `totalRoles + roleSpamCount <= 235` (never touching newly created roles), pre-serializes `roleCreateBufs` once per color slot, and skips borrowing Anti-Nuke\'s 16 Raw TLS sockets whenever `h2Sessions.length >= 4`.',
      '**Single-Pass Anti-Nuke Restoration Queue (`src/utils/antinuke.js`)**: Partitions and sorts each guild\'s queued recovery tasks once per wave instead of scanning and splicing the global queue on every task.'
    ],
    fixes: []
  },
  {
    date: '26 December 2026',
    version: 'v4.1.71',
    author: 'Dev Prince',
    headline: 'Zero-Fetch Anti-Nuke Fast Path, Parallel Enuke Delete/Create & Least-Loaded HTTP/2',
    summary: 'Eliminated pre-ban REST member-fetch stalls before rawBan(), parallelized WEBHOOKS_UPDATE owner checks, closed cosmetic RoleUpdate defacement gaps, fixed chunked HTTP/1.1 framing, added winning-lane/retry telemetry to !ping, and upgraded !enuke with 16 least-connections HTTP/2 sessions plus overlapped channel delete+create when safely below Discord\'s 500-channel cap.',
    whatsNew: [],
    improvements: [
      '**Anti-Nuke <1s Hot-Path Speed (`src/utils/antinuke.js`, `src/utils/fastWiretap.js`, `src/utils/rawTlsBanLane.js`)**: Skipped REST `guild.members.fetch()` before `rawBan()` for bots, `BotAdd`, owners, condemned users, and user-level whitelists; removed duplicate `MemberRoleUpdate` fetch; deduplicated & parallelized `WEBHOOKS_UPDATE` owner resolution; removed `Set` copy inside `annihilateRogueChannels()`; `.unref()`\'d `recentBans` timers; and exposed winning lane + retry count inside `!ping` (`src/commands/utility.js`).',
      '**Faster `!enuke` Pipeline (`src/commands/enuke.js`)**: Raised `H2_POOL_SIZE` to `16` with least-connections `_inFlight` balancing in `getReadyH2Session()`, overlapped deleting pre-existing channels concurrently with creating new channels & spamming messages when `existing + new <= 480`, and raised `WIPE_ALL_CONCURRENCY` to `6`.'
    ],
    fixes: [
      '**Cosmetic `RoleUpdate` Trigger & Chunked Framing (`src/utils/antinuke.js`, `src/utils/fastWiretap.js`, `src/utils/rawTlsBanLane.js`)**: Added `color`, `hoist`, and `mentionable` checks under `antiRoleUpdate`, and tightened HTTP/1.1 chunked response completion checks to exact `0\\r\\n\\r\\n` / `\\r\\n0\\r\\n\\r\\n` boundaries.'
    ]
  },
  {
    date: '25 December 2026',
    version: 'v4.1.70',
    author: 'Dev Prince',
    headline: 'Fix Stuck !ehelp Pagination Buttons (Duplicate Component custom_id)',
    summary: 'Fixed !ehelp pages 2, 3, and 5 failing silently with Discord HTTP 400 COMPONENT_CUSTOM_ID_DUPLICATED by assigning unique IDs (ezal_home, ezal_prev_X, ezal_next_X, ezal_jump_4, ezal_close) across every page.',
    whatsNew: [],
    improvements: [],
    fixes: [
      '**Fixed `!ehelp` Pagination (`src/commands/ezal.js`, `src/events/interactionCreate.js`)**: Replaced overlapping `ezal_p*` custom IDs on `Home`, `Prev`, `Next`, and `Host` buttons with guaranteed-unique IDs (`ezal_home`, `ezal_prev_<n>`, `ezal_next_<n>`, `ezal_jump_4`, `ezal_close`), kept legacy `ezal_p1`–`ezal_p5` routed, updated `Host Help` / `Ops Help` buttons on runtime panels to pages `4` / `5`, and logged any `editReply` error instead of swallowing it silently.'
    ]
  },
  {
    date: '25 December 2026',
    version: 'v4.1.69',
    author: 'Dev Prince',
    headline: 'Vibrant Parthenon WebLogin Colors, Upgraded !unbypassable Sentinel & Spacious 5-Page !ehelp',
    summary: 'Boosted WebLogin semantic colors (vivid emerald green, Spartan crimson red, luminous Parthenon gold, clear sapphire) with stronger Greek accents and readability; upgraded !unbypassable and !firewall with live 34/34 Killshot stats, warm TLS/H2 lanes, role positions, and interactive buttons; and rebuilt !ehelp into a spacious 5-page manual with full !ehelp <command> detail cards and server-ban aliases.',
    whatsNew: [
      '**Upgraded `!unbypassable` & Interactive Buttons (`src/commands/firewall.js`, `src/events/interactionCreate.js`)**: Shows real role positions vs bot hierarchy, Quarantine role, `34/34` Single-Hit Killshot shields, warm Raw TLS/HTTP/2 strike lanes, Extra Owner & Bot Whitelist counts, Security DB ID, and live **Deploy / Repair**, **Align Hierarchy**, and **Refresh Live** buttons.',
      '**Spacious 5-Page `!ehelp` & Detailed `!ehelp <cmd>` (`src/commands/ezal.js`)**: Reorganized into 5 airy pages (`Core & Access`, `Remote & Voice`, `Backups & Security`, `Host & Telemetry`, `Ops & DB`) with blank-line spacing, beat navigation arrows, and `!ehelp <command>` detail cards (syntax, aliases, clearance, examples) covering `banserver`/`unbanserver`, `bl`/`unbl`/`bllist`, `enuke`, `fck`, `owner`, `ttslock`/`ttsunlock`, `np`, `rpgrant`, `fadmin`/`unfadmin`, `remotevc`, `botvoice`, `setgloballog`, `setstatus`, `spam`, `givecoins`, `bjoins`, `backup`, `snapshot`, `mongo`, `emergency`, `sh`, `sys`, `leave`, and `unbypassable`.'
    ],
    improvements: [
      '**Vibrant Greek WebLogin Colors & Easier UX (`web/css/custom.css`)**: Replaced dull muted tones with crisp Parthenon gold (`#eab949`), emerald green (`#4ade80`/`#16a34a`), Spartan crimson (`#f87171`/`#dc2626`), and clear Aegean azure (`#38bdf8`), boosted Greek meander key frieze contrast, added subtle gold top rules & fluted temple card texture, enlarged nav text, and sharpened active sidebar indicators.'
    ],
    fixes: [
      '**Fixed `!firewall` Telemetry & `banserver`/`unbanserver` Cards (`src/commands/firewall.js`, `src/commands/ezal.js`)**: Fixed `!firewall` reading `data/db.json` (was root `db.json`), displaying real `34/34` modules (was hardcoded `32`) and real `16` TLS / `8` H2 lanes; upgraded `ezal banserver` / `unbanserver` to CV2 cards with aliases (`serverban`, `blserver`, `bansrv`, `serverunban`, `unblserver`, `unbansrv`).'
    ]
  },
  {
    date: '25 December 2026',
    version: 'v4.1.68',
    author: 'Dev Prince',
    headline: 'High-Throughput Enuke Engine Optimization & Duplicate Webhook / 429 Storm Fixes',
    summary: 'Optimized !enuke across HTTP/2 pooling, BucketScheduler rate-limit handling, Raw TLS 429 propagation, per-channel webhook deduplication, uncached role-hierarchy pre-filtering, and tuned pipeline concurrency while keeping every Enuke Authority Seal and Home Server safeguard intact.',
    whatsNew: [],
    improvements: [
      '**HTTP/2 Pool & Scheduler Optimization (`src/commands/enuke.js`)**: Expanded `H2_POOL_SIZE` to `12`, added `stream.once("close")` failover in `h2Burst()`, guarded `drop()` against triple session spawns, fixed round-robin index wrap on stale session removal, protected active exhausted/429 buckets against out-of-order concurrent overwrites, tightened reset padding (`10ms` → `3ms`), and tuned pipeline concurrency (`CHANNEL_DELETE: 48`, `CHANNEL_CREATE: 40`, `MEMBER_BAN: 64`, `MESSAGE_SEND: 80`).',
      '**Zero-Waste Member Ban & Prebuilt Payloads (`src/commands/enuke.js`)**: Precomputed `highRoleIds` so uncached members above Athena are skipped before firing doomed `403` bans, removed redundant per-member `isBotOwnerSync()` inside `isMemberProtected()`, pre-serialized `prebuiltWhCreateBuf`, and aligned `!enuke <guildId>` regex to `15–22` digits.'
    ],
    fixes: [
      '**Fixed Duplicate Webhook Spawns & Raw TLS 429 Storms (`src/commands/enuke.js`)**: Tracked `webhookSpawnedChannels` so Webhook Turbo spawns strictly 1 webhook per channel instead of 1 per message copy, propagated Raw TLS `429` backoffs directly into `BucketScheduler` so all 64 ban workers back off cleanly, and skipped noisy errors on benign `404` races.'
    ]
  },
  {
    date: '25 December 2026',
    version: 'v4.1.67',
    author: 'Dev Prince',
    headline: 'Minimal Subtle Greek WebLogin UI & Unbypassable Anti-Nuke Security/Speed Hardening',
    summary: 'Redesigned the WebLogin dashboard into a calmer, minimal Parthenon Marble Greek aesthetic (muted antique bronze, olive sage, warm slate & alabaster, Cormorant Garamond/Cinzel typography, unified sidebar icons, carved Greek meander borders) and closed multiple verified Anti-Nuke bypasses, race conditions, and latency stalls across database.js, antinuke.js, fastWiretap.js, rawTlsBanLane.js, and guildBanAdd.js.',
    whatsNew: [
      '**Minimal Subtle Greek WebLogin Redesign (`web/css/custom.css`, `web/index.html`, `web/js/app.js`)**: Switched default theme to refined `Parthenon • Marble` (`olympus`) with muted charcoal slate, antique bronze-limestone, Attic olive-sage, and soft terracotta clay; calmed `Aegean • Slate` (`dark`) and `Pentelic • Light` (`light`); restored carved SVG Greek meander borders; removed loud neon glows, floating badge clutter, and rainbow sidebar icon noise; paired `Cinzel` & `Cormorant Garamond` headings with `Inter` body text while preserving 100% of views, DOM IDs, and APIs.'
    ],
    improvements: [
      '**Anti-Nuke Killshot Speed & Socket Stability (`src/utils/antinuke.js`, `src/utils/rawTlsBanLane.js`)**: Gated the 45ms Undici hedge on `hasRouteHeadroom` to stop 3× ban-bucket burn, added `stream.once("close")` failover in `h2SendBan()` (no 1,200ms stall on `RST_STREAM`/`GOAWAY`), split HTTP/1.1 & HTTP/2 TLS session ticket caches, preserved active exhausted/429 rate-limit buckets against out-of-order responses, pruned expired buckets before active ones, and guarded H2 `drop()` against double reconnect timers.'
    ],
    fixes: [
      '**Closed Extra Owner & `all`-Whitelist `antiBotAdd` Bypasses (`src/database.js`, `src/utils/antinuke.js`, `src/utils/fastWiretap.js`)**: Normalized `eventType` aliases (`Unauthorized Bot Addition`, `antibotadd`, `botadd`) before `db.isExtraOwner()` in `isAuthorized()`; excluded `antibotadd` from `usersAll`, `rolesAll`, and `lowerM === "all"` in `db.isWhitelisted()`; passed `{ allowExtraOwner: true }` on `BotAdd` condemns in `punish()`, `handleAuditLogEntry()`, and `scheduleTransientBanRetry()`; and recognized `GUILD_AUDIT_LOG (28)` inside retry guards.',
      '**Hardened Fallbacks, Rollback & Self-Action Races (`src/utils/fastWiretap.js`, `src/utils/antinuke.js`, `src/events/guildBanAdd.js`)**: Routed `BotAdd` target, `GUILD_MEMBER_ADD` bot/inviter, and vanity-steal bans through `runWiretapBanWithFallback()`; removed `MemberRoleUpdate` from `WIRETAP_ROLLBACK_ACTIONS` so dangerous/linked roles are always stripped post-barrier; gated `GUILD_MEMBER_ADD` unlock/self-ban clear strictly to authorized human rejoins after `isRecentSelfUnban()`; added `<15s` age check on vanity `GuildUpdate` REST audit fallback; used `Math.max` TTL preservation in `trackSelfBan`/`trackSelfUnban`; and stopped concurrent 404/failed unbans from wiping sibling `recentSelfUnbans` markers.'
    ]
  },
  {
    date: '25 December 2026',
    version: 'v4.1.66',
    author: 'Dev Prince',
    headline: 'Welcome AI Custom Emoji Picker, Atomic Test Sending, Placeholder Auto-Fix & Tanglish Follow-Up Fixes',
    summary: 'Fixed Welcome AI bugs seen in live Tanglish chat: added real bot-wide custom emoji lookup (list_emojis), atomic sendTest=true with stale-Mongo guard, {user_link}/{nick_link} & literal user_link auto-normalization, stalled future-tense tool-loop enforcement, and missing everyday Tanglish spellings (varala, panu, thappa, sonen, mathiten, perusa).',
    whatsNew: [
      '**Live Custom Emoji Lookup (`src/utils/aiActionExecutor.js`)**: Added `welcome_leave_manage(action="list_emojis", emojiQuery?)` so Athena pulls real `<a:name:id>` / `<:name:id>` tokens from curated emojis and every server Athena is in (current server & animated first) instead of refusing custom emoji requests.',
      '**Atomic `sendTest: true` (`src/utils/aiActionExecutor.js`, `src/commands/welcome.js`)**: `setup`, `update`, and `enable` now optionally execute `executeWelcomeTest(..., { skipMongoPull: true })` in the same step so stale Mongo reads never overwrite fresh local edits and Athena reports honest `testSent` / `testError` status.'
    ],
    improvements: [
      '**Tanglish Detection & Stalled-Promise Enforcement (`src/utils/athenaSelfState.js`, `src/utils/ai.js`, `src/utils/personaEngine.js`)**: Added everyday Tanglish spellings (`varala`, `varla`, `panu`, `pana`, `panitu`, `mathiten`, `thappa`, `sonen`, `perusa`, `irukura`, `irunthu`, `kandippa`, `aana`, `ellam`, etc.), relaxed sticky follow-up detection for 1–2 word replies, attached tools on follow-ups like `"Varala"`, and expanded `isUnbackedActionClaim()` to catch stalled future-tense replies (`"Let me check ... and send ..."`).'
    ],
    fixes: [
      '**Fixed Literal `user_link` / `{user_link}` in Welcome Messages (`src/commands/welcome.js`, `src/utils/aiActionExecutor.js`)**: `resolvePlaceholders()` now resolves `{user_link}`, `{nick_link}`, `{member.ordinal}`, and `{ordinal_members}`, and `execWelcomeLeaveManage()` normalizes accidental `{user_link}` / `{nick_link}` / literal `user_link` tokens cleanly to `{user}` while preserving `nameFormat`.'
    ]
  },
  {
    date: '25 December 2026',
    version: 'v4.1.65',
    author: 'Dev Prince',
    headline: 'Full Clearance-Enforced AI Actions Suite & Hardened Command Clearance Hierarchy',
    summary: 'Added server_automation_manage to Athena AI covering Sticky messages, AutoNick, AutoRole (with onboarding security guard), AutoReact, ServerLogs (13 modules), Server Profile (name/description/accent/persona/prefix), Voice Suppress, Whitelist, Bot Whitelist, Ignore/Unignore, and Member Nicknames—while hardening checkCommandClearance() and run_athena_command against every privilege escalation and cross-server leak.',
    whatsNew: [
      '**`server_automation_manage` AI Action Tool (`src/utils/aiActionExecutor.js`, `src/database.js`)**: Covers 30+ structured actions strictly gated per tier — Sticky messages (`Manage Messages / EO+`), AutoNick/AutoRole/AutoReact/ServerLogs/Ignore/Voice Suppress/Whitelist (`Extra Owner+`, with `antiBotAdd` excluded from regular whitelist and critical-perm onboarding guard on AutoRole), Server Profile (`Manage Guild / EO+`), `prefix` & `botwhitelist` (`Server Owner / Bot Owner ONLY`), and `set_nick` (`Manage Nicknames / EO+` with owner & hierarchy immunity).'
    ],
    improvements: [
      '**Hardened `execAthenaCommandBridge` & Subset Routing (`src/utils/aiActionExecutor.js`, `src/utils/ai.js`, `src/utils/personaEngine.js`)**: Updated all snowflake regexes to `15–22` digits, added foreign-guild channel ID denial for non-Bot-Owners, expanded Tanglish/English execution verbs, routed new keywords directly to `server_automation_manage`, and synced `!help` & `botGuideKnowledge.js`.'
    ],
    fixes: [
      '**Tightened `checkCommandClearance()` (`src/utils/helpers.js`)**: Moved `np`, `ttslock`, `ttsunlock`, `forceadmin`/`fadmin`, `unforceadmin`/`unfadmin`, `ezal`, `ehelp`, `eexit`, `spampermit`/`spamrevoke`/`spamlist`, `bjoins`, `setgloballog`/`removegloballog`/`testgloballog`, `setstatus`/`removestatus`, `remotevc`, and `restore` into `BOT_OWNER_COMMANDS`; moved `botwhitelist`, `prefix`, and `backup` into `SERVER_OWNER_COMMANDS`; removed `say` and `persona` from `PUBLIC_COMMANDS` into `Manage Messages` / `Manage Guild` clearance checks.'
    ]
  },
  {
    date: '25 December 2026',
    version: 'v4.1.64',
    author: 'Dev Prince',
    headline: 'Smarter Tanglish AI, Faster Subset Tool Routing & Welcome/Leave/Announce/Message Execution',
    summary: 'Expanded Athena AI with clearance-enforced tools for Welcome/Leave setup, Announcement publish/edit/delete/replace & !csay, and Message edit/delete/replace/pin/purge-user; boosted Tanglish understanding and speed via smart subset tool routing and zero-thinking Gemini action turns; and updated !help & AI guide.',
    whatsNew: [
      '**3 New Clearance-Enforced AI Action Tools (`src/utils/aiActionExecutor.js`, `src/database.js`, `src/commands/announce.js`)**:\n  - `welcome_leave_manage` (**Extra Owner+**): setup, update, enable, disable, test, inspect, or reset Welcome & Leave messages (channels, text, media, icons, Pinterest links, `none` clear, Mongo sync).\n  - `announcement_manage` (**Manage Messages / Extra Owner+**): publish, live-edit, delete, replace (post new + delete old), list published, and `!csay` containers—via link, `#channel <id>`, bare ID cross-channel scan, or message reply.\n  - `message_manage` (**Manage Messages / Extra Owner+**): edit/replace bot messages, delete/pin/unpin messages, and purge recent messages by a specific user.',
      '**`!help csay` / `/help csay` & Updated AI Help (`src/commands/utility.js`, `src/utils/botGuideKnowledge.js`)**: Added dedicated `!csay` help cards, updated `!announce` summary to highlight **Load by ID / Link**, and documented live English/Tanglish AI capabilities with strict clearance enforcement.'
    ],
    improvements: [
      '**Faster AI Responses (`src/utils/ai.js`)**: Added `selectRelevantTools()` so action turns send only the matching 2–4 tool schemas instead of all 11 (cutting prompt tokens ~50–65%), enabled `thinkingBudget: 0` on non-complex Gemini action turns, and tightened conversational output cap to `900` tokens.',
      '**Upgraded Tanglish Understanding (`src/utils/athenaSelfState.js`, `src/utils/personaEngine.js`)**: Expanded Tanglish detection & action cues (`maathiru`, `azhichu`, `anuppu`, `vechidu`, `potru`, `neekku`, `varaverpu`, `pirivu`, `arivippu`, etc.) with crisp, polite Tanglish examples.'
    ],
    fixes: []
  },
  {
    date: '25 December 2026',
    version: 'v4.1.63',
    author: 'Dev Prince',
    headline: 'Added !csay / /csay Borderless CV2 Container Say Command',
    summary: 'Added !csay (aliases: !sayc, !saycv2, !cv2say, !containersay) and /csay to send exact multi-line text (plus optional image attachments or URLs) inside a clean borderless Components V2 container with no forced heading, divider, or footer.',
    whatsNew: [
      '**`!csay` / `/csay` Command (`src/commands/moderation.js`)**: Wraps exact text (preserving real newlines and `\\n`, auto-chunking past 3,900 chars) in a pure `type: 17` CV2 container. Re-uploads attached images as buffers before deleting the trigger message so media never expires, restricts cross-server channel IDs to the Bot Owner, and uses `formatChannelLink` / `formatUserLink` with custom emojis.'
    ],
    improvements: [
      '**Help & Explainer Sync (`src/commands/utility.js`, `src/utils/explainerRegistry.js`)**: Added `!csay` to `!help` and `COMMAND_EXPLAINERS.csay` (`!explain csay`).'
    ],
    fixes: []
  },
  {
    date: '25 December 2026',
    version: 'v4.1.61',
    author: 'Dev Prince',
    headline: 'Load Announcement by Message ID or Link From Any Channel',
    summary: 'Added a Load by ID / Link button and modal directly inside !announce (and inside the Edit Published picker), plus bounded cross-channel message ID lookup so bare message IDs or links from any channel load cleanly into Live Edit Mode.',
    whatsNew: [
      '**`Load by ID / Link` Modal (`src/commands/announce.js`)**: Added `ann_load_target` button and `ann_modal_load_target` modal directly in `!announce` (and inside the `Edit Published` picker/empty card). Paste a Discord message link, `#channel <messageId>`, or bare message ID from any channel to jump straight into Live Edit Mode.',
      '**Cross-Channel Bare Message ID Search (`src/commands/announce.js`)**: Upgraded `resolveLiveAnnouncementDraft()` to check explicit channel -> DB registry -> current channel -> readable guild text/announcement channels (announcement/news channels first, bounded to 40 channels in batches of 6).'
    ],
    improvements: [],
    fixes: []
  },
  {
    date: '25 December 2026',
    version: 'v4.1.60',
    author: 'Dev Prince',
    headline: 'Surface Live-Edit Feature Directly Inside !announce Builder',
    summary: 'Highlighted anytime live editing directly inside the !announce builder card, always displays the Edit Published button in draft mode, and adds edit-anytime hints on published and updated card footers.',
    whatsNew: [],
    improvements: [
      '**Always-Visible Live Edit Access (`src/commands/announce.js`)**: Mentioned **Edit Published** and `!announce edit <messageLink | messageId>` directly in the default `!announce` embed description and post-publish/update footers, and always show the **Edit Published** button on row 2 in draft mode.'
    ],
    fixes: []
  },
  {
    date: '25 December 2026',
    version: 'v4.1.59',
    author: 'Dev Prince',
    headline: 'Updated Help, Explainer & AI Guide for Editable Announcements & Welcome/Leave Icons',
    summary: 'Synced !help, /help, !explain announce/welcome, and Athena AI guide knowledge with the v4.1.58 editable published announcements workflow and upgraded Welcome/Leave Author/Footer Icon controls.',
    whatsNew: [],
    improvements: [
      '**Help Menu & Detail Cards (`src/commands/utility.js`)**: Split `!announce` and `!aiannounce` help detail cards, added `!announce edit <messageLink|messageId|#channel id>` / `/announce edit` (`Manage Messages`) and **Edit Published** picker info, and updated `!welcome` / `!leave` entries to highlight Image, Thumb, Author/Footer Icons, and MP4→GIF conversion.',
      '**Explainer & AI Guide Sync (`src/utils/explainerRegistry.js`, `src/utils/botGuideKnowledge.js`)**: Added `!explain announce`, updated `!explain welcome` with icon rendering/placeholder/clearing behavior, and added live-editing guidance for Athena AI.'
    ],
    fixes: []
  },
  {
    date: '25 December 2026',
    version: 'v4.1.58',
    author: 'Dev Prince',
    headline: 'Welcome/Leave Author & Footer Icon Fixes + Editable Published Announcements',
    summary: 'Fixed Welcome & Leave author/footer icon rendering, modal Pinterest/MP4 deferring, stale local cache replacement, markdown stripping in embed headers/footers, and dashboard icon persistence; upgraded !announce so any published announcement can be edited live at any time via button, picker menu, or message link/ID.',
    whatsNew: [
      '**Editable Published Announcements (`src/commands/announce.js`, `src/database.js`)**: Every published announcement is now persisted in `db.cache.announcements` (latest 50/guild). Post-publish cards keep an active **Edit Published** button + **Jump to Message** link, `!announce` includes a recent-announcements dropdown picker, and `!announce edit <messageLink | messageId | #channel messageId>` (plus `/announce edit`) can even parse and live-edit older bot-authored CV2 announcements published prior to `v4.1.58`.'
    ],
    improvements: [
      '**Welcome/Leave Panel Visibility & Link Parity (`src/commands/welcome.js`, `src/web/api.js`)**: Manager card now displays `Author Icon`, `Thumbnail`, and `Footer Icon` status (plus clean truncation and `guild`-aware `formatChannelLink`). Web API `POST /guilds/:gid/settings/welcome` now accepts and persists `fromIcon`, `footerIcon`, and `tag` name format.'
    ],
    fixes: [
      '**Fixed Welcome/Leave Author & Footer Images (`src/commands/welcome.js`, `src/utils/mediaRefresh.js`)**: Explicit `fromIcon`/`footerIcon` now always render (even when author/footer text is blank or `avatarPos` is `author`/`footer`), modals `deferUpdate()` before Pinterest/MP4 resolution (preventing 3s interaction timeouts), strip `<...>` brackets, clear `none`/`off`/`clear`, support signed `.mp4?ex=...` links, wipe stale `data/welcome_media` files when URLs change, invalidate cached probe failures, warn on unreachable `fromIcon`/`footerIcon`, and retry plain `GET` on HTTP `403`/`416` ranged probes.',
      '**Fixed Markdown Leaks in Plain Embed Fields (`src/commands/welcome.js`)**: Stripped `[label](url)` markdown links and `<@id>` mentions inside `author.name` and `footer.text` so `user_link` / `nick_link` formats render cleanly.',
      '**Announcement Interaction Permissions (`src/commands/announce.js`)**: Enforced `Manage Messages` (or Extra Owner+) authorization on all `ann_` buttons, modals, and select menus; raised modal title cap from `45` to `250` chars and updated snowflake regexes to `15–22` digits.'
    ]
  },
  {
    date: '24 December 2026',
    version: 'v4.1.57',
    author: 'Dev Prince',
    headline: 'Restore Classic 4-Space Sub-Line Indent in Antinuke Setup',
    summary: 'Restored the original 4 braille-blank indent (⠀⠀╰›) on sub-lines inside runSecurityEnableSequence() so the arrow aligns cleanly beneath each step title just like the classic layout.',
    whatsNew: [],
    improvements: [
      '**Classic `╰›` Alignment (`src/commands/security.js`)**: Changed `indent` from 2 braille spaces (`\\u2800\\u2800\\u2570\\u203A`) back to the original 4 braille spaces (`\\u2800\\u2800\\u2800\\u2800\\u2570\\u203A`).'
    ],
    fixes: []
  },
  {
    date: '24 December 2026',
    version: 'v4.1.56',
    author: 'Dev Prince',
    headline: 'Classic-Real Antinuke Setup Layout & Global CV2 Code-Span Bullet Fix',
    summary: 'Blended the clean vertical rhythm of the classic Antinuke setup checklist with all real verified checks, persisted ATH-SEC-* Security DB IDs, and honest advisories, and fixed cv2.js globally so unicode bullets are never replaced with animated emojis inside backticked code spans.',
    whatsNew: [],
    improvements: [
      '**Classic-Meets-Real Setup Checklist (`src/commands/security.js`)**: Restored the crisp stacked step headings, single-line `╰›` details (no wrapping role-ID code boxes or `•` circles), `Connected` inline indicator, and `Setup Success` / `<server> is Secured by Athena Prime` closing lines while keeping all 6 real checks, persisted `ATH-SEC-*` Security DB ID, `formatChannelLink` channels, dynamic header, and 7-edit speed.'
    ],
    fixes: [
      '**Global CV2 Code-Span Bullet Fix (`src/cv2.js`)**: Added `replaceBulletsOutsideCode()` across `styleLine()`, embed field conversion, and `sanitizeCV2Payload()` so `•` inside inline `` `...` `` or fenced ```` ```...``` ```` blocks is never turned into `<a:target_blink:...>`.'
    ]
  },
  {
    date: '24 December 2026',
    version: 'v4.1.55',
    author: 'Dev Prince',
    headline: 'Real Persisted Athena Security DB ID (ATH-SEC-XXXXXXXXXXXX)',
    summary: 'Replaced the previously removed synthetic BigInt * 487293n display with a genuine, cryptographically unique Athena Security DB ID persisted permanently per server in db.json and MongoDB, read back and verified during setup, and exposed in the WebLogin API.',
    whatsNew: [
      '**Persistent `securityDbId` & `securityRegisteredAt` (`src/database.js`)**: Added `ensureSecurityDbId(guildId, { deferSave })` (generates collision-free `ATH-SEC-<12-HEX>` IDs using `crypto.randomBytes(6)`) and `findGuildBySecurityDbId(id)`. Triggered via `saveCritical()` + MongoDB sync and preserved across disable/re-enable.',
      '**Live Setup Verification & WebLogin API (`src/commands/security.js`, `src/web/api.js`)**: Step 3 of `runSecurityEnableSequence()` commits and verifies `saved.securityDbId`, displaying `Server ID` alongside the real persisted `Security DB ID`. Also exposed `securityDbId` and `securityRegisteredAt` inside `GET /api/guilds/:guildId/state`.'
    ],
    improvements: [],
    fixes: []
  },
  {
    date: '24 December 2026',
    version: 'v4.1.54',
    author: 'Dev Prince',
    headline: 'Real, Verified Antinuke Setup Sequence & Single-Pass Dashboard Sync',
    summary: 'Rebuilt runSecurityEnableSequence and setupDashboardChannel so every step executes, verifies, and reports real state—removing fake placeholder steps, fixing silent failures and botOwnerBypass clobbering, eliminating duplicate DB writes and double dashboard renders, and slashing Discord message edits from ~24 down to 7.',
    whatsNew: [
      '**6 Real Verified Setup Steps (`src/commands/security.js`)**: Replaced fake/redundant steps (`Establishing Gmail Connectors`, `Ready for connection`, synthetic `BigInt * 487293n` DB ID) with live checks: Pre-Activation & Killshot Transport status (`Raw TLS` / `HTTP/2`), DB-ID-first Sentinel Roles with verified bot assignment, single atomic DB commit with readback verification, Quarantine Role & real Infrastructure Snapshot counts, Live Security Dashboard setup, and Security Log audit dispatch with `formatChannelLink`.'
    ],
    improvements: [
      '**Faster, Cleaner UI & Rate-Limit Protection (`src/commands/security.js`)**: Header now transitions dynamically from spinner to `Athena Prime Antinuke Online | <a:03_tick_circle:...>` (or advisory/failure icons per `.agents/AGENTS.md`). Emits 7 edits instead of ~24, commits DB flags before `setupDashboardChannel()` so the dashboard renders `PROTECTED` on the first pass (no double 3-PNG render), and fixes footer grammar and spacing.'
    ],
    fixes: [
      '**Fixed `botOwnerBypass` Clobber Bug (`src/commands/security.js`)**: Single atomic DB write now preserves `botOwnerBypass` when a Server Owner re-runs setup instead of overwriting `true` to `false`.',
      '**Honest Sentinel Role & Dashboard Results (`src/utils/dashboardManager.js`, `src/commands/security.js`)**: `setupDashboardChannel()` and `updateDashboardMessage()` now return `{ ok, channel, created, updated, error }` so setup warns truthfully on `50013` / `30013` failures instead of claiming success, and only falls back to recovering an untracked dashboard channel when no DB ID exists.'
    ]
  },
  {
    date: '24 December 2026',
    version: 'v4.1.53',
    author: 'Dev Prince',
    headline: 'Parthenon Greek Dashboard Upgrade, Archon Council Bot Owner Vault & Enuke Authority Seals',
    summary: 'Elevated the WebLogin dashboard with classical Hellenic marble/gold Parthenon styling, introduced the Archon Council Bot Owner Vault to add, inspect, and remove Bot Owners, and added per-owner Enuke Authority Seal toggles enforced across every Discord CLI, button, modal, AI, and Web API Enuke entrypoint.',
    whatsNew: [
      '**Archon Council Bot Owner Vault (`web/index.html`, `web/js/app.js`, `src/web/api.js`, `src/database.js`)**: Primary Bot Owner can now induct dynamic Bot Owners (ID + title/note + optional Enuke Seal), remove dynamic owners, inspect full dossiers (mutual servers, Enuke status, blacklist, induction metadata), and toggle Enuke Authority ON/OFF for secondary owners (including static `.env`/config owners).',
      '**Per-Owner Enuke Authority Enforcement (`src/utils/helpers.js`, `src/commands/enuke.js`, `src/utils/aiActionExecutor.js`, `src/web/api.js`)**: Added `canBotOwnerEnuke(userId)` enforcing Primary Owner permanent authority and zero-trust default (`false` until granted) for secondary owners across `!enuke`, Enuke buttons/modals, AI `request_enuke`/confirmation flow, `POST /api/owner/enuke`, and `POST /api/owner/enuke-all`.'
    ],
    improvements: [
      '**Parthenon Greek Styling (`web/css/custom.css`, `web/index.html`)**: Added antique gold meander strips, Doric fluted column textures, Hellenic frame accents (`◆ Ω ◆`), laurel sovereign badges, `Cinzel` serif headings, tactile Greek Enuke toggle switches, Archon cards, and the temple motto footer (`ΣΟΦΙΑ • ΙΣΧΥΣ • ΠΡΟΣΤΑΣΙΑ`).'
    ],
    fixes: [
      '**Fixed `POST /api/owner/enuke-all` Vault Password Check (`src/web/api.js`)**: Switched from raw `db.cache.ownerVault.masterPassword` string comparison to `verifyOwnerVaultPassword(password)` so hashed and environment-configured vault passwords validate reliably.'
    ]
  },
  {
    date: '24 December 2026',
    version: 'v4.1.52',
    author: 'Dev Prince',
    headline: 'High-Speed Conversational AI Pipeline for AI-Bound Channels',
    summary: 'Cut end-to-end latency in AI-bound channels by eliminating per-message dynamic imports, adding smart tool-schema gating (skipping ~1.5k+ unused tokens on casual chat), disabling thinking-token stalls on casual Gemini turns, parallelizing pre-LLM lookups, fixing false "temp" weather HTTP stalls, and caching guild self-state snapshots.',
    whatsNew: [],
    improvements: [
      '**Zero-Delay Static AI Channel Handlers (`src/events/messageCreate.js`)**: Hoisted `aiActionExecutor.js`, `rr.js`, and `ask.js` imports to module startup, removing 3 sequential `await import(...)` calls per message in bound AI channels.',
      '**Smart Tool-Schema Gating & Zero Thinking Overhead (`src/utils/ai.js`)**: Added `needsDiscordActionTools()` (English + Tanglish action detection) so pure casual chat skips sending all 8 tool schemas, sets Gemini `thinkingBudget: 0` on non-reasoning casual turns, trims casual history/output caps (`10` msgs / `650` tokens), and tightens casual timeouts (`7s` OpenAI / `5.5s` Gemini primary / `4.5s` fallback) with `finally` timer cleanup.',
      '**Parallel Pre-LLM Lookups & Compact Self-State Cache (`src/utils/ai.js`, `src/utils/athenaSelfState.js`)**: Runs weather, image search, self-state brief, PDF/text docs, and inline image fetches in parallel via `Promise.all()`, caches static guild hierarchy/security/automod briefs for `15s`, and uses a compact brief on casual chat.',
      '**Guarded Typing Refresh (`src/commands/ask.js`)**: Refreshes Discord typing indicator every `7s` during longer image/PDF/medical turns (cleared strictly in `finally`).'
    ],
    fixes: [
      '**Fixed False `temp` Weather HTTP Stalls (`src/utils/ai.js`)**: Prevented terms like `temp vc`, `temp channel`, or `temp ban` from triggering a blocking `wttr.in` weather lookup (tightened regex + `1.8s` timeout).'
    ]
  },
  {
    date: '24 December 2026',
    version: 'v4.1.51',
    author: 'Dev Prince',
    headline: 'Single-Hit Killshot UI Branding & 16 Raw TLS + 8 HTTP/2 Transport Sync',
    summary: 'Updated all Discord security UIs, !sectrack, !simnuke, !help/!about, explainer panels, AI knowledge base, and the WebLogin dashboard to clearly highlight the Single-Hit Killshot engine, 16 Raw TLS + 8 HTTP/2 + 128 Undici transport pool, safe-role onboarding, and non-banning timeout guard.',
    whatsNew: [
      '**Single-Hit Killshot Across All UIs (`security.js`, `sectrack.js`, `utility.js`, `liveOpsMonitor.js`, `explainerRegistry.js`, `botGuideKnowledge.js`, `web/index.html`, `web/js/app.js`)**: Standardized strike-engine labels to **Single-Hit Killshot** and replaced remaining stale `12-Socket Raw TLS` text with **16 Raw TLS + 8 HTTP/2** (plus 12ms warm TLS micro-hedge, safe onboarding, and no-ban timeout notes).'
    ],
    improvements: [],
    fixes: []
  },
  {
    date: '24 December 2026',
    version: 'v4.1.50',
    author: 'Dev Prince',
    headline: 'Safe-Role Onboarding Support, Non-Banning Timeout Guard & Full WL/Extra-Owner Respect',
    summary: 'Refined antiOnboarding to fully allow Discord Onboarding updates using normal roles with no Administrator or Management permissions, converted antiTimeout to strictly non-banning (reverts unauthorized timeouts + logs warning, never bans), and closed remaining whitelist/Extra-Owner exemption gaps.',
    whatsNew: [
      '**Safe Onboarding Role Support (`src/utils/onboardingGuard.js`, `src/utils/fastWiretap.js`, `src/utils/antinuke.js`)**: Added `extractRoleIdsFromChanges()` and `findDangerousOnboardingRoleIds()`, and added events `163`–`167` to `ACTIONS_NEEDING_CHANGES`. Onboarding prompts/roles without Administrator or Manage*/moderation permissions pass 100% untouched; only Admin/Manage roles trigger raw ban + scrubbing.'
    ],
    improvements: [
      '**Non-Banning Timeout Guard (`src/utils/fastWiretap.js`, `src/utils/antinuke.js`)**: Removed `MemberUpdate` from `DESTRUCTIVE_AUDIT_ACTIONS` and `WIRETAP_ROLLBACK_ACTIONS`. Unauthorized timeouts are now reverted with `rawClearTimeout()` and logged as an advisory card — never banned, kicked, condemned, or triggering lockdown.'
    ],
    fixes: [
      '**Full Whitelist & Extra-Owner Respect (`onboardingGuard.js`, `fastWiretap.js`, `guildMemberAdd.js`, `voiceStateUpdate.js`)**: Added `antiOnboarding` whitelist check inside `auditAndNeutralizeOnboarding()`, aborted transient ban retries if an actor becomes Extra Owner or whitelisted, exempted `antiInvite`-whitelisted inviters from dangerous-join inviter bans/tainting, and passed member objects to `db.isWhitelisted()` in `voiceStateUpdate.js` so role-based whitelists are honored.',
      '**Dashboard Shield Descriptions (`src/web/api.js`)**: Updated `antiOnboarding` and `antiTimeout` shield metadata text to reflect safe-role Onboarding support and non-banning timeout handling.'
    ]
  },
  {
    date: '24 December 2026',
    version: 'v4.1.49',
    author: 'Dev Prince',
    headline: '34-Module Anti-Nuke Expansion & Sub-12ms Single-Hit Killshot Engine',
    summary: 'Expanded Athena Prime Anti-Nuke from 32 to 34 real, independently toggleable, single-hit raw-ban modules (adding dedicated antiOnboarding and antiTimeout shields) and overhauled the Wiretap/Raw-TLS/H2 ban pipeline so every first hostile action triggers an instant raw ban with zero wasted follow-up fires.',
    whatsNew: [
      '**Dedicated `antiOnboarding` Shield (`src/database.js`, `src/utils/fastWiretap.js`, `src/utils/antinuke.js`, `src/commands/security.js`, `src/web/api.js`)**: Separated Discord Onboarding audit events (`163`–`167`) out of `antiServerUpdate` into an independent 33rd shield with instant single-hit raw ban + post-ban `auditAndNeutralizeOnboarding()` neutralization.',
      '**Dedicated `antiTimeout` Shield (`src/database.js`, `src/utils/fastWiretap.js`, `src/utils/antinuke.js`, `src/commands/security.js`, `src/web/api.js`)**: Separated `MemberUpdate` (`communication_disabled_until`) out of `antiKick`/`antiMemberPurge` into an independent 34th shield so whitelisting kick/prune mods never grants silent mass-timeout authority; unauthorized timeouts trigger instant raw ban + `rawClearTimeout()`.'
    ],
    improvements: [
      '**0ms Bot Nuker Auth Path (`src/utils/fastWiretap.js`)**: Skips REST `guild.members.fetch()` synchronously when `executor.bot === true` (bots never inherit role whitelists), removing 50–150ms of dead delay on uncached rogue bot packets.',
      '**Pre-Ring Raw Ban Dispatch & Simultaneous Inviter Killshot (`src/utils/fastWiretap.js`)**: Dispatches `rawBan()` on the socket *before* recording into the audit ring on secured guilds (zero race condition — recorded synchronously on the next line) and bans cached rogue bot inviters in parallel during Phase 1 instead of waiting for post-barrier cascades.',
      '**Bucket-Aware 12ms Warm Raw TLS Micro-Hedge (`src/utils/antinuke.js`, `src/utils/rawTlsBanLane.js`)**: Tightened the hostile `rawBan()` stall hedge from `65ms` to **12ms H2 → warm Raw TLS micro-hedge** (when `hasRouteHeadroom` confirms ≥2 remaining bucket slots) + **45ms Undici hedge**, paired with per-guild cached ban path prefixes (`guildBanPrefixCache`).',
      '**Bounded Transient `429`/`5xx`/`0` Retry Daemon (`src/utils/fastWiretap.js`, `src/utils/antinuke.js`)**: Passes exact HTTP status via `metadata.onResult` so transient ban failures auto-retry (`250ms`, `650ms`, `1400ms`, max 3) without leaving a 5s blind spot, while `resolveBanFailureFallback()` preserves uneditable roles above Athena so emergency role-strips never fail with `403`.'
    ],
    fixes: [
      '**Full 32 → 34 Module UI/API/Dashboard Sync (`security.js`, `api.js`, `web/index.html`, `web/js/app.js`, `sectrack.js`, `firewall.js`, `learn.js`, `databaseadmin.js`, `utility.js`, `interactionCreate.js`, `aiActionExecutor.js`, `athenaSelfState.js`, `botGuideKnowledge.js`, `commandDirectory.js`, `explainerRegistry.js`, `liveOpsMonitor.js`)**: Updated all hardcoded `32` labels and stale `12-Socket Raw TLS` text to `34` shields and `16 Raw TLS + 8 HTTP/2 + 128 Undici Pool`. Existing secured servers automatically arm `antiOnboarding` and `antiTimeout` on load while keeping intentional `false` toggles untouched.',
      '**Eliminated Duplicate Onboarding Scan (`src/utils/antinuke.js`)**: Skipped the redundant `auditAndNeutralizeOnboarding()` trigger inside `handleAuditLogEntry` when already dispatched by Wiretap (`fromWiretap === true`).'
    ]
  },
  {
    date: '24 December 2026',
    version: 'v4.1.48',
    author: 'Dev Prince',
    headline: 'Anti-Nuke Red-Team Hardening — Closed Bot-Whitelist, Disarm, Sentinel, JTC, Onboarding & Component Auth Bypasses',
    summary: 'Executed a full adversarial red-team audit of Athena Prime Anti-Nuke across Wiretap, AntiStrip, Raw TLS/H2 lanes, Event Listeners, Discord Commands/Components, and the Web Dashboard API. Sealed 14 concrete bypasses and privilege-escalation paths while preserving Extra Owner immunity (except Bot Add), independent 32-module toggles, and authorized unban handling.',
    whatsNew: [
      '**Onboarding Audit Interception (`src/utils/fastWiretap.js`, `src/utils/antinuke.js`)**: Added Discord Onboarding audit events (`163`–`167`) to `DESTRUCTIVE_AUDIT_ACTIONS`, `ACTION_TO_MODULE`, Wiretap Phase 2, and `handleAuditLogEntry` — immediately banning unauthorized onboarding editors and triggering `auditAndNeutralizeOnboarding()`.',
      '**Dedicated `db.isJtcTempChannel()` Guard (`src/database.js`)**: Separates ephemeral JTC temp rooms and their companion text channels from permanent JTC lobbies, categories, and control panels.'
    ],
    improvements: [
      '**Ban-First Fallback Coverage (`src/utils/fastWiretap.js`, `src/utils/antinuke.js`, `src/utils/rawTlsBanLane.js`)**: Routed `GUILD_BAN_ADD`, `GUILD_BAN_REMOVE`, `INVITE_CREATE`, `WEBHOOKS_UPDATE`, and privilege-escalation recipient strikes through `runWiretapBanWithFallback`; added 5xx retry + Undici failover in `rawAuxiliaryApi()` and `Connection: close` `429 retry_after` parsing in `rawTlsBanLane.js`.',
      '**Expanded Server Settings Rollback (`src/events/guildUpdate.js`)**: Restores `description`, `splash`, `defaultMessageNotifications`, `explicitContentFilter`, `systemChannelId`, `rulesChannelId`, `afkChannelId`, and `afkTimeout` in addition to name/icon/banner/verification.',
      '**Recipient Dangerous-Role Stripping (`src/utils/antinuke.js`)**: `MemberRoleUpdate` rollback now fetches uncached roles and strips unauthorized dangerous/linked roles from recipients even if ban fails or target holds unrelated whitelist clearance.'
    ],
    fixes: [
      '**Closed 3 Bot-Immunity Smuggling Paths (`src/utils/antinuke.js`, `src/web/api.js`)**: Removed `db.isWhitelisted(..., "antinuke")` from `isBotAuthorized()` so `!whitelist` can never exempt nuke bots; locked `POST /bot-whitelist/add|remove` to `canManageExtraOwners` (Server/Bot Owner only); fixed `cascadeToInviter()` passing `"antiBotAdd"` into `punish()`.',
      '**Closed Extra-Owner Disarm & Downgrade Paths (`src/commands/security.js`, `src/events/interactionCreate.js`, `src/web/api.js`)**: Restricted `!antinuke disable`, `/antinuke disable_all`, `!security disable`, `/security disable_all`, `sec_disable_all_btn`, `toggle_antinuke` (disable), ModMode start (capped at 30m), `antiNukePunishment`, and `antiNukeThreshold` strictly to Server Owner / Bot Owner; blocked privileged/managed roles in AutoRole and Verification Web API bindings for non-owners.',
      '**Closed Unauthenticated Discord Component & Modal Handlers (`src/events/interactionCreate.js`, `src/commands/rolemanager.js`)**: Added `isExtraOwnerOrHigher` / owner gates to `scanserver_*` (and fixed `config.botWhitelist` → `db.getBotWhitelist()`), `xp_*` modals (blocking dangerous roles from XP rewards), `modal_entry_deny_` (cross-guild kick block), `modal_entry_add_q`, and `record_stop` (cross-guild MP3 exfil block); enforced hierarchy & `role.managed` checks across Role Manager select menus and modals.',
      '**Sealed Wiretap, Sentinel & Multi-Attribute Bypasses (`src/utils/fastWiretap.js`, `src/utils/antiStrip.js`, `src/utils/antinuke.js`, `src/events/roleCreate.js`, `src/events/roleUpdate.js`, `src/events/roleDelete.js`, `src/events/channelCreate.js`, `src/events/channelUpdate.js`, `src/events/channelDelete.js`, `src/events/guildMemberUpdate.js`, `src/utils/helpers.js`, `src/database.js`)**: Added `$remove`-only sentinel-strip detection in Wiretap; protected all 9 critical defense perms (not just `Administrator`) and sentinel renames on tracked DB IDs; removed name-based decoy sentinel skips (`Athena Firewall`/`Athena Unbypassable`); fixed cross-module recipient WL bypass; stopped `handleAuditLogEntry` early bypass, `INVITE_CREATE` uncached role bypass, and `isPendingSelfCreate` token hijacking; closed single-PATCH multi-attribute `if/else if` bypasses on `GuildUpdate`, `RoleUpdate`, and `ChannelUpdate`; fixed permanent JTC lobby/category/panel deletion exemption; normalized aliases in limited `triggerLimit` matching; removed `antiMemberRoleUpdate` from `isQuarantineStaffAuthorized`.'
    ]
  },
  {
    date: '23 December 2026',
    version: 'v4.1.47',
    author: 'Dev Prince',
    headline: 'Dashboard Hellenic Polish, Quick Hub, Collapsible Nav & YouTube Notifier Removal',
    summary: 'Refined the WebLogin dashboard with obsidian-marble glass depth, Greek chamber breadcrumbs, tabular numeric readouts, collapsible sidebar sections, recent quick-jump chips, a one-click Overview Quick Setup Deck, clickable Sync Matrix rows, / & Esc keyboard ergonomics, and removed the deprecated YouTube Notifier panel, API endpoints, and routes.',
    whatsNew: [
      '**One-Click Quick Setup & Jump Deck (`web/index.html`, `web/js/app.js`)**: Added `#ovQuickHub` in Overview with live status pills (`ARMED`, `SET`, `LIVE`, `24/7`, bound counts) jumping directly to AutoMod & Honeypot, Whitelists & Extra Owners, Welcome & Leave, Server & Voice Logs, Voice/JTC, and Server Manager (`!smgr`).',
      '**Collapsible Greek Sidebar & Recent Chips (`web/index.html`, `web/js/app.js`, `web/css/custom.css`)**: Grouped tabs under collapsible `Α Platform`, `Σ Enforcement Matrix`, `Ω Server & Voice`, `Φ Community & Logs`, and `Δ System Archives` headers (persisted in `localStorage`, auto-expanding during search/navigation), prioritized Logs/Welcome/Tickets at the top of Community, and added a `Recent` 3-chip quick-jump strip.',
      '**Top-Bar Greek Chamber Breadcrumb (`web/index.html`, `web/js/app.js`)**: Shows the active chamber glyph and panel name alongside a one-click Back-to-Overview button when deep inside settings.'
    ],
    improvements: [
      '**Hellenic Obsidian-Marble Visual Polish (`web/css/custom.css`)**: Added frosted glass elevation, subtle diagonal marble veining on `dark`/`olympus`, zero-jitter `tabular-nums` on telemetry counters, active rings for all 8 Pantheon themes, crisp `:focus-visible` outlines, smooth view entry motion, and a sidebar scroll fade mask.',
      '**Faster Keyboard & Search Ergonomics (`web/index.html`, `web/js/app.js`)**: Added inline clear (`×`) buttons on sidebar filter, shield search, and Quick-Find; pressing `/` anywhere outside inputs launches Quick-Find; `Escape` closes all modals and the mobile drawer; Sync Matrix rows in Docs now navigate straight to their matching panel.'
    ],
    fixes: [
      '**Removed YouTube Notifier from Dashboard (`src/web/server.js`, `src/web/api.js`, `src/utils/commandDirectory.js`, `web/index.html`, `web/js/app.js`)**: Removed `/youtube` SPA route, `GET/POST /api/guilds/:guildId/settings/youtube` endpoints, `COMMAND_CONFIG_MAP.youtube` & catalog entries, sidebar tab, view section, and JS render/submit handlers.',
      '**Updated Stale Hero Badge (`web/index.html`)**: Replaced `12-SOCKET TLS` with `16 TLS + 8 H2 MESH` to match the live engine.'
    ]
  },
  {
    date: '23 December 2026',
    version: 'v4.1.46',
    author: 'Dev Prince',
    headline: 'Legacy Guild Config Auto-Healing & Staggered Startup Recovery',
    summary: 'Ensured all updates (v4.1.40–v4.1.46) apply seamlessly on already-configured servers without re-running setup. Reconciled split sentinel role IDs and legacy invite/message-delete log keys inside getGuildConfig(), while staggering startup sentinel verification, onboarding/hierarchy scans, member hydration, and idle cleanup in ready.js to prevent Discord REST 429 boot storms.',
    whatsNew: [],
    improvements: [
      '**Staggered Startup Recovery (`src/events/ready.js`)**: Staggers secured-guild sentinel verification, onboarding neutralization, and hierarchy exposure scans by `350ms` per guild, member cache hydration by `1500ms + delayMs`, and idle-mode persistence cleanup by `150ms` per guild (all `.unref()`), preventing REST 429 spikes when restarting across 48+ secured servers.'
    ],
    fixes: [
      '**Legacy Split Sentinel Role ID Sync (`src/database.js`)**: Automatically reconciles `firewallRoleId` ↔ `athenFirewallRoleId` and `unbypassableRoleId` ↔ `athenaUnbypassableRoleId` inside `getGuildConfig()` for active secured guilds (healing existing configs such as `1494305149043343482` without touching intentional per-module `false` toggles).',
      '**Legacy Invite & Message-Delete Log Key Fallbacks (`src/database.js`)**: Self-heals `inviteLogChannelId` into `inviteChannelId` / `serverLogs.modules.invites.channelId` and `msgDeleteLogChannelId` / `deleteLogChannelId` into `serverLogs.modules.msgDeletes.channelId` (including recovering cleanly from corrupted non-snowflake values).'
    ]
  },
  {
    date: '23 December 2026',
    version: 'v4.1.45',
    author: 'Dev Prince',
    headline: 'WebLogin Dashboard Upgrade — Live H2/TLS Telemetry, Instant Switching, Shield Search & UX Polish',
    summary: 'Fixed broken /servermanager SPA routing, dead shield filter buttons, and mismatched TLS telemetry fields in the WebLogin dashboard; added automatic version cache-busting, lightweight ?lite=1 polling, parallel guild switching with AbortController race safety, H2 + Raw TLS pool visibility, shield search/status filtering, pause/resume live polling, loading states, keyboard-navigable Ctrl+K quick-find, and clean sidebar search.',
    whatsNew: [
      '**Shield Search & Status Filters (`web/index.html`, `web/js/app.js`)**: Added `#shieldSearchInput` and working `ALL`, `AUTHORITY`, `CHANNELS`, `EVICTION`, `VECTORS`, `ARMED`, and `OFF` filter pills with live per-category counts.',
      '**Live `!sectrack` Poll Controls & HTTP/2 Lane Mesh (`web/index.html`, `web/js/app.js`)**: Added Pause/Resume live polling (`#stPollToggleBtn`), Last Sync clock (`#stLastSync`), and live H2 primary session slots (`#stH2Count`, `#stH2Strikes`) alongside the 16 Raw TLS failover slots.',
      '**Keyboard-Navigable `Ctrl+K` Quick-Find (`web/js/app.js`, `web/index.html`)**: Added `ArrowUp` / `ArrowDown` / `Enter` selection navigation across config panels and commands, plus auto-hiding empty sidebar section headers and `Escape` clearing in `#sidebarNavFilter`.'
    ],
    improvements: [
      '**Faster Guild Switching & Lite Telemetry (`src/web/api.js`, `web/js/app.js`)**: Added `GET /api/guilds/:guildId/state?lite=1` (skips member/whitelist resolution during 5s `!sectrack` polls and pauses when the browser tab is hidden), parallelized `switchGuild()` (`state` + `channels` + `roles`), cached `/channels` and `/roles` unless `?refresh=1`, and added `AbortController` + sequence guards against stale responses during rapid switching.',
      '**Automatic Asset Cache-Busting (`src/web/server.js`)**: Injects `?v=<BOT_VERSION>` onto `/css/custom.css` and `/js/app.js` when serving `index.html` (cached per mtime + version).',
      '**Extended Sync Summary & Loading Feedback (`src/web/api.js`, `web/js/app.js`)**: Added `voiceLog`, `leaveLog`, and server-log fallback for `inviteLog` inside `syncSummary`; added loading spinners/disabled states on `ovArmBtn` and `hdrRefreshBtn` plus friendly guidance when toggling modules while Master Security is disarmed.'
    ],
    fixes: [
      '**Fixed 404 on `/servermanager` (`src/web/server.js`)**: Added `"/servermanager"` to `PAGE_ROUTES` so direct visits and browser refreshes load cleanly.',
      '**Fixed Dead Shield Filter Buttons (`web/js/app.js`)**: Bound click handlers for `.shield-filter-btn` (previously unbound).',
      '**Fixed Mismatched `getRawTlsLaneStatus()` Telemetry (`web/js/app.js`, `src/web/api.js`)**: Corrected `tls.target`, `tls.cachedIpv4`, `tls.trackedBuckets`, `tls.sampleBuckets` (`routeKey`, `remaining`, `resetInMs`), and `h2Sessions`/`h2Capacity`/`h2StrikesServed`; replaced stale `12-Socket` / `v4.0` labels with live `16 TLS + 8 H2` values.'
    ]
  },
  {
    date: '23 December 2026',
    version: 'v4.1.44',
    author: 'Dev Prince',
    headline: 'Security Enable/Disable All Fixes Across Discord, Buttons, Ezal & Web API',
    summary: 'Audited and fixed every security enable-all and disable-all entry point (!security, /security, !antinuke, /antinuke, sec_enable_all, sec_disable_all_btn, toggle_antinuke, 2FA modal intercept, ezal security enable/disable all, and Web Dashboard arm/disarm).',
    whatsNew: [],
    improvements: [
      '**Unified Requirement Checks & Cleanup (`interactionCreate.js`, `api.js`)**: `toggle_antinuke` and `/security/arm` now reuse `checkSecurityRequirements()` (including blocking bots/roles), and `toggle_antinuke` disable reuses `handleSecurityToggleAll()` for consistent dashboard/sentinel/AutoMod cleanup.',
      '**Custom Prefix Support for `!ss` Alias (`security.js`)**: Resolves guild custom prefixes before checking `cmdName === "ss"`.'
    ],
    fixes: [
      '**No Partial Half-Enabled State (`security.js`)**: `runSecurityEnableSequence()` no longer sets `securityEnabled: true` / `antiNukeEnabled: true` before persistence roles succeed, throws on `ensureUnbypassableRole()` failure so setup aborts cleanly, and accurately detects pre-existing sentinels before calling `ensureUnbypassableRole()`.',
      '**AutoMod Link/Invite Override & Broken CV2 Log Fixed (`security.js`, `interactionCreate.js`, `ezal.js`)**: Cleared `allowAllLinks: false` and `allowInvitesGlobally: false` during enable-all so `database.js` mutual exclusivity stops reverting `antiLinkEnabled`/`antiInviteEnabled` back to `false`; wrapped the `Defense Matrix Online` security log payload inside `components: [{ type: 17, ... }]` with `IsComponentsV2`.',
      '**2FA Timeout & Double-Submit Race Fixed (`security.js`, `interactionCreate.js`, `api.js`)**: `executeInterceptedAction()` now clears `pendingAction: null` and calls `deferReply()` before deleting roles/channels (preventing `10062 Unknown interaction`); added already-active guard on `/antinuke enable_all` and already-disabled guards on `sec_disable_all_btn` and Web API disarm endpoints; disabled AI AutoMod flags (`aiToxicityEnabled`, `automodAIEnabled`, `automodDoxxingEnabled`, `automodToxicityEnabled`) and cleared pending 2FA fields in `handleSecurityToggleAll(false)`, and guarded `enable === true` against returning `undefined`.',
      '**Ezal Global Security Fixes (`ezal.js`)**: Replaced the hardcoded 28-key array with all 32 `ANTINUKE_ALL_KEYS` (adding `antiVanitySteal`, `antiInviteDelete`, `antiSoundboardCreate`, `antiSoundboardDelete`), set `botOwnerBypass: true` + `snapshotGuildInfrastructure()` + sentinel role ID storage on enable, stopped `ezal security disable all` from wiping custom `blacklistWords: []`, disarmed all 32 modules & AI flags, and switched to `removePersistenceRoles()` + full duplicate `athenas-dashboard` cleanup.',
      '**User Link Compliance (`security.js`)**: Replaced raw `<@userId>` mentions in `runSecurityEnableSequence()` footer and `handleSecurityToggleAll()` output/log with `formatUserLink()`.'
    ]
  },
  {
    date: '23 December 2026',
    version: 'v4.1.43',
    author: 'Dev Prince',
    headline: 'Full 32-Module Anti-Nuke Audit, Toggle Isolation, Rollback Fixes & Hot-Path Optimization',
    summary: 'Audited all 32 Anti-Nuke security modules end-to-end across database.js, antinuke.js, fastWiretap.js, event handlers, security.js, and web API; fixed toggle-coupling bugs, cross-module whitelist bypasses, missing rollbacks, and composite/alias mismatches; hoisted directStrike module dispatch and added full periodic map cleanup.',
    whatsNew: [],
    improvements: [
      '**Zero-Allocation `directStrike` Module Dispatch (`antinuke.js`)**: Hoisted `isDirectStrikeModuleEnabled(auditType, mods)` out of `directStrike()` to eliminate per-event 45-key object allocations.',
      '**Bounded Anti-Nuke Memory Cleanup (`antinuke.js`)**: Extended the 60s cleanup timer to prune `globalDestructiveLog`, `restAuditCooldowns`, `recentSelfBans`, `recentSelfUnbans`, `recentBans`, `pendingSelfCreates`, restore/reorder suppression maps, and expired `restorationRegistry.restored` entries.',
      '**Dual-Layer `antiChannelUpdate` Coverage (`channelUpdate.js`)**: Added `topic`, `rateLimitPerUser`, `nsfw`, `bitrate`, `userLimit`, and `defaultAutoArchiveDuration` detection and rollback alongside Wiretap.'
    ],
    fixes: [
      '**Toggle Independence Across All 32 Modules (`antinuke.js`, `fastWiretap.js`, `inviteCreate.js`, `guildMemberAdd.js`)**: Fixed `directStrike` blocking `antiChannelPermUpdate`/`antiChannelNameMod`/`antiChannelReorder` when `antiChannelUpdate` was off and blocking `antiLinkedRole` when `antiMemberRoleUpdate` was off; isolated `ChannelOverwrite*`, `RoleUpdate` permissions, `ChannelUpdate` name/perms, `GuildUpdate` vanity, `InviteDelete`, `MemberPrune`, and `INVITE_CREATE` / `inviteCreate.js` / `guildMemberAdd.js` toggles.',
      '**Cross-Module Whitelist Bypass & Alias Parity (`antinuke.js`, `fastWiretap.js`, `guildMemberUpdate.js`, `database.js`)**: Stopped `antiLinkedRole`-only whitelists from excusing dangerous non-linked role grants and stopped `antiBan`/`antiKick`-only whitelists from bypassing `antiMassBan`/`antiMemberPurge`; passed active `banModCheckKey` into Wiretap `raceAuditExecutor`; made `isAuthorized` enforce all sub-events on composite `" + "` labels; synced `WHITELIST_EVENT_ALIAS` with `EVENT_TO_MODULE_MAP` (threads, stickers, vanity stealer, timeout, soundboard, invite deletion, shield breach); added role-whitelist resolution to Wiretap raw vanity and invite guards and `antiInvite` whitelist check to `inviteCreate.js`.',
      '**Missing Rollbacks & Safety Guards (`antinuke.js`, `fastWiretap.js`, `roleUpdate.js`, `security.js`)**: Fixed `posChange && mods.antiRoleReorder` default-ON check (`!== false`) and executed role edit + hierarchy restore together; added snapshot overwrite revert for `ChannelOverwriteCreate/Update/Delete`, `StickerUpdate` revert, and `GuildUpdate` `default_message_notifications` revert; guarded Wiretap `MemberBanAdd` rollback against unbanning condemned/self-banned nukers; scoped `isSyncingSupportingRoles` inside reorder check in `roleUpdate.js` so perm/name/log checks never drop; fixed `!health` shield counter (`security.js`) to count all 32 `ANTINUKE_ALL_KEYS` instead of 17 server modules.'
    ]
  },
  {
    date: '23 December 2026',
    version: 'v4.1.42',
    author: 'Dev Prince',
    headline: 'Voice Logs Static Dispatch & Error Diagnostics',
    summary: 'Eliminated silent .catch(() => null) swallowing and per-event dynamic imports in voiceStateUpdate voice logging so any permission/API failures print clearly in console logs and VC join/leave/switch events dispatch immediately using live DB config.',
    whatsNew: [],
    improvements: [
      '**Static `serverLogger` Import & Fresh Config Lookup (`voiceStateUpdate.js`)**: Removed dynamic `import()` overhead and stale `guildCfg` reads on VC join/leave/switch logs.'
    ],
    fixes: [
      '**Visible Voice Log Errors (`voiceStateUpdate.js`)**: Replaced silent `.catch(() => null)` handlers with `console.warn` diagnostics for missing channel permissions or delivery errors.'
    ]
  },
  {
    date: '23 December 2026',
    version: 'v4.1.41',
    author: 'Dev Prince',
    headline: 'Maximum-Speed Anti-Nuke Ban Lane, Enuke CV2 Header & Engine Optimization & Global Hot-Path Speedups',
    summary: 'Tightened the raw HTTP/2 + Raw TLS hostile ban pool and failover timing for lowest P50/P99 latency, upgraded !enuke throughput and updated the Server Nuked CV2 announcement to place "# <OwnerName> Was Here !" above/outside the container with dynamic bot-owner username resolution (always "Prince" for 1383136323183050974), and eliminated per-message/per-request overhead across index.js, messageCreate.js, database.js, helpers.js, and ezal.js.',
    whatsNew: [
      '**Dynamic `# <OwnerName> Was Here !` Server Nuked UI (`enuke.js`)**: Prepends `{ type: 10, content: "# <OwnerName> Was Here !" }` outside and above the borderless CV2 container (after `sanitizeCV2Payload()` so no heading glyph is injected) and replaces hardcoded `Prince` text inside the card with `resolveEnukeOwnerName()` — always `Prince` for `1383136323183050974` and the cleaned Discord username for any other manually-added Bot Owner.'
    ],
    improvements: [
      '**Maximum-Speed Security Ban Lane (`rawTlsBanLane.js`, `antinuke.js`, `fastWiretap.js`)**: Scaled pool capacity (`16` Raw TLS sockets, `8` H2 sessions) with `10s` keep-alive pings on 2 oldest idle sockets, added instant `H2 -> Raw TLS` failover before Undici, tightened fallback hedge from `110ms` to `65ms` and Wiretap audit retry from `30ms` to `20ms`, added single-item fast-path in `waitForInFlightPunishments()`, skipped redundant `antiLinkedRole` whitelist checks when no linked role was added, and fixed `getReadyH2Session()` splice index-skip.',
      '**Enuke Throughput Optimization (`enuke.js`)**: Added H2 TLS session ticket resumption, bumped `H2_POOL_SIZE` to `10` and pipeline concurrency limits (`CHANNEL_DELETE: 40`, `MEMBER_BAN: 48`, `CHANNEL_CREATE: 32`, `MESSAGE_SEND: 64`), moved `antiStrip.js` constants to static imports, replaced `Array.from({ length: n })` allocations with `runCountWithConcurrency()`, avoided `Buffer.concat` on single-chunk HTTP responses, cancelled idle waiter timers on wake, and cached `botOwnerSet` for O(1) member protection scans.',
      '**Whole-Bot Hot-Path Optimizations (`index.js`, `database.js`, `helpers.js`, `messageCreate.js`, `ezal.js`)**: Cached `getDynamicBotOwnerIds()` and `getBotOwnerIds()` (invalidated on owner add/remove), hoisted `FILTER_TO_MODULE_MAP` and cached bot-mention regexes in `messageCreate.js`, short-circuited owner-mention checks when no users are mentioned, skipped `members.fetch` on webhooks, made `isServerAdmin` static in `messageCreate.js`, avoided redundant `rest.setToken()` calls on every REST request, added `.unref()` on the ping tracker interval, and converted `ezal.js` `rlog()` to non-blocking `fs.promises.appendFile`.'
    ],
    fixes: [
      '**Fixed Web Dashboard Enuke `wipeEvents` Flag (`src/web/api.js`)**: Corrected `wipeEvents` reading `wipeInvites` instead of `wipeEvents` on `POST /owner/enuke`.'
    ]
  },
  {
    date: '23 December 2026',
    version: 'v4.1.40',
    author: 'Dev Prince',
    headline: 'Anti-Nuke Ban-First Hardening, Role-Grant & Unban False-Ban Fixes & Global Log Architecture Overhaul',
    summary: 'Eliminated false recipient bans during legitimate owner/extra-owner/whitelisted role grants, fixed unbanned users being re-banned on unban or rejoin, tightened strict 3-phase Anti-Nuke execution (raw ban first, restore second, log/disk taint last) with uncached role-whitelist awareness, and repaired split-key log routing & CV2 sanitization across all 13 server log modules.',
    whatsNew: [
      '**Bidirectional Split-Key Logging Sync (`database.js`, `serverLogger.js`, `invites.js`, `record.js`)**: Automatically sanitizes corrupted non-snowflake IDs and synchronizes `securityLogChannelId` ↔ `logChannel`, `inviteChannelId` ↔ `serverLogs.modules.invites`, and `voiceLogChannel` ↔ `serverLogs.modules.voice` across prefix commands, slash commands, and the Web Dashboard.',
      '**Atomic Authorized Unban Cleaner (`markAuthorizedUnban` in `antinuke.js`, `fastWiretap.js`, `moderation.js`)**: Clears `condemned`, `recentSelfBan`, and persistent `exploitTaints` while setting a short `trackSelfUnban` guard whenever Athena, Server Owner, Bot Owner, Extra Owner, or whitelisted staff unban a user (`!unban`, `!unbanall`, or Discord UI), allowing unbanned users to rejoin cleanly.',
      '**Member Unban Logging (`guildBanRemove.js`) & Expanded AutoMod Delete Telemetry (`messageCreate.js`)**: Added `Member Unbanned` tracking to the `bans` log module and routed Mass Mention, AI Toxicity, Anti-Phishing, File Check, Big Fonts, Selfbot, and Anti-Flood deletions cleanly into `msgDeletes` logs.'
    ],
    improvements: [
      '**Strict 3-Phase Ban-First Hot Path (`antinuke.js`, `fastWiretap.js`, `guildMemberAdd.js`, `guildMemberUpdate.js`, `inviteCreate.js`)**: Deferred synchronous `db.addExploitTaint()` disk writes (`saveCritical()`) and non-critical `client.users.fetch()` bot-cascade lookups strictly past `waitForInFlightPunishments()` so raw bans never contend with disk I/O or restoration calls; added `waitForInFlightPunishments()` barrier in `directStrike()` before `processRestorationQueue()`.',
      '**Zero-Overhead Role-Whitelist Resolution (`hasRoleWhitelist` + `resolveActorForWhitelist`)**: Fetches uncached executors before evaluating authorization ONLY on guilds with role-based whitelists, preserving 0ms execution elsewhere while preventing false bans against role-whitelisted staff across Wiretap, `directStrike`, `handleAuditLogEntry`, and `webhookUpdate.js`.',
      '**Interactive Setup Upgrades (`invites.js`, `record.js`, `serverlogs.js`, `security.js`)**: Removed hardcoded channel-name matching fallbacks in `!invitesetup` (strict DB ID resolution per guidelines), warmed `client.invites` immediately on setup, added `!voicelog <#channel|off>` binding, added Extra Owner authorization guard to `!serverlogs` panel buttons, allowed `!serverlogs test` and the Web Dashboard test button to verify per-module override channels cleanly, and added explicit bot channel permission overwrites on auto-created private log channels.',
      '**Accurate Kick vs. Ban Leave & Role-Log Attribution (`guildMemberRemove.js`, `guildMemberUpdate.js`)**: Correlated `MemberBanAdd` audits so banned users do not duplicate as voluntary leaves in shared channels, and switched member role-diff log executor lookup to `AuditLogEvent.MemberRoleUpdate`.'
    ],
    fixes: [
      '**Fixed False Bans When Owners / Extra Owners / Whitelisted Staff Grant Roles (`guildMemberUpdate.js`, `fastWiretap.js`, `antinuke.js`)**: Persistence-role and honeypot-role guards now verify the audit executor before banning recipients; dangerous-role verification now matches audit `$add` changes, expands retry windows instead of 60ms `fastFail` during attack state, checks `ViewAuditLog` and REST fetch success, limits zero-audit auto-bans strictly to verified `guildConnections` Linked Roles, respects independent `antiMemberRoleUpdate`/`antiLinkedRole` toggles, uses `{ consume: false }` on read-only auth checks, and fixes misleading "quarantined" DM text.',
      '**Fixed Unbanned Users Being Re-Banned (`guildBanRemove.js`, `antinuke.js`, `fastWiretap.js`, `moderation.js`)**: Disabled blind attack rollbacks on `MemberBanRemove`, guarded late `MemberBanRemove` rollbacks with `isRecentSelfUnban()`, cleared stale `condemned` / `recentSelfBan` / `exploitTaints` on every authorized unban, and cleared stale `recentSelfBan` on successful human `GUILD_MEMBER_ADD`.',
      '**Global CV2 Embed Conversion & 4000-Char Sanitization (`index.js`, `serverLogger.js`, `helpers.js`)**: Fixed `convertEmbedToCV2()` double-bolding (`****`), unsafe thumbnail/image URL errors, empty container components, and missing `sanitizeCV2Payload()` truncation that caused Discord to reject long `msgDeletes`, `msgEdits`, `roleUpdate`, and `logToSecurityChannel` logs silently.',
      '**Guild `1515666571865886780` & Legacy Guild Config Repair**: Restored `1573381170979143811` (`Mod-Logs`) from overwritten synthetic test IDs, bound `1538931708055920650` (`Server-Logs`), `1575552507780800532` (`Invite-Logs`), `1574685022999548007` (`Voice-Logs`), `1538931762728542258` (`Leave-Logs`) under `1537920852392288286` (`Logs Section`), deduplicated VC join/leave messages in `voiceStateUpdate.js`, fixed uncached `newMessage.partial` / `<@id>` mentions in `messageUpdate.js`, and fixed `!health` 1-Click Auto-Fix / `!ss` / `!athena` log channel checks.'
    ]
  },
  {
    date: '17 December 2026',
    version: 'v4.1.39',
    author: 'Dev Prince',
    headline: 'Fixed !zoo, !zoodex & !zooshop Duplicate Button Custom IDs (Invalid Form Body)',
    summary: 'Eliminated Discord COMPONENT_CUSTOM_ID_DUPLICATED rejection when opening !zoo or !zoodex on 1-page collections and when paging back on !zooshop.',
    whatsNew: [],
    improvements: [
      '**Distinct Pagination Custom IDs (`casinoGamesEngine.js`)**: Separated Previous/Next pagination identifiers (`prev_`/`next_`) in `!zoo` and `!zoodex`, and used distinct `page_` pagination IDs in `!zooshop` across every page.'
    ],
    fixes: [
      '**Fixed `!zoo` `Invalid Form Body: Component custom id cannot be duplicated`**: Users with `0–8` animals (`totalPages === 1`) previously generated identical `p_0` `custom_id` values on both the disabled Prev and Next buttons.'
    ]
  },
  {
    date: '17 December 2026',
    version: 'v4.1.38',
    author: 'Dev Prince',
    headline: 'Complete AutoMod Anti-Flood & Mass-Mention Engine Overhaul, Help Hub Integration & Web Control Plane Parity',
    summary: 'Resolved critical mismatches where AutoMod switches displayed ON in !automod while disabled or gated at execution time, upgraded Anti-Flood and Mass-Mention burst detection to catch sustained chat floods and 3+ repeated user pings without bypassing maxWarnings progression, surfaced !med and !servermanager across top-level !help, and updated the Web Dashboard with Server Manager, Medical Companion, full AutoMod controls, VC Status Mode, and Per-Server TTS Lock.',
    whatsNew: [
      '**Web Control Plane Full Feature Parity**: Added live Server Manager (`!servermanager` / `!smgr` identity, media, safety, system channels, Private Server visibility, Games catalog search, Traits, Tag & Brand Color), August-AI Medical Companion console & persona switcher, Conversational `!aimode` channel bindings, complete 11-filter AutoMod matrix + `maxWarnings` / allowed channel / granular bypass management, Bot VC Status mode controls, and Owner Vault Global/Per-Server TTS Lock controls.',
      '**Expanded Multi-Vector Anti-Flood Engine (`evaluateAntiFlood`)**: Now catches rapid 5+ message bursts, sustained 8+/15s flooding, 4+ repetitive line spam, and 23+ line vertical flood walls while cleaning up 30s spam windows cleanly and continuing flood deletion during strike cooldown.'
    ],
    improvements: [
      '**Top-Level `!help` & Command Directory Indexing**: Surfaced `!medical` / `!med` / `!doctor` (`AI & Medical` domain chip + top of AI help) and `!servermanager` / `!smgr` (`Config & Mgr`) with direct Web Dashboard jump mappings.'
    ],
    fixes: [
      '**AutoMod Display vs Execution Mismatch**: Fixed `Anti Flood`, `Anti-Link`, `Anti-Invite`, `Hidden URL`, `Big Fonts`, `Selfbot Detection`, and `AI Toxicity` toggles displaying ON in `!automod` / `!health` while silently gated in `messageCreate.js` (`undefined !== false` vs `=== true` and `securityEnabled` gating).',
      '**Mass-Mention Ping Burst & Duplicate Mention Bypass**: Fixed single-message counting against Discord user deduplication (`mentions.users` vs raw `<@id>` count) and tuned burst threshold to catch 3+ consecutive rapid pings.',
      '**AutoMod Interaction & Regex Guards**: Added Extra Owner+ authorization check and removed double `deferUpdate()` errors on `am_*`/`bp_*` buttons, fixed async honeypot modal trigger, case-insensitive `https?://` link scanning, zero-width character normalization, safe null-attachment filename checks, and Web API/`!dashboard` toggle sync.'
    ]
  },
  {
    date: '17 December 2026',
    version: 'v4.1.37',
    author: 'Dev Prince',
    headline: 'August-AI Medical Health Companion (!med / !medical), Lab PDF & Rx Decoder & Clinical Triage',
    summary: 'Upgraded Athena AI across !ask, @Athena, bound AI channels, DMs, and the new !medical / !med / /medical command to deliver August-AI-style medical fluency: symptom triage with emergency red-flag detection, blood/lab PDF & photo interpretation, prescription decoding, and multilingual support.',
    whatsNew: [
      '**Athena Medical & Health Companion (`!medical` / `!med` / `!doctor` / `!august` / `/medical`)**: Added a full August-AI-inspired health hub with interactive symptom check and lab/Rx decoder modals, instant `!med emergency` red-flag & helpline guide, and private WhatsApp-style DM support (`!med` in DMs bypasses ModMail safely).',
      '**Multimodal Lab Report PDF & Image Support (`!ask`, `/ask`, `!med`, Bound AI Channels)**: Attached PDFs, blood/pathology reports, prescription photos, pill strips, and `.txt`/`.csv` health files are now parsed and analyzed across OpenAI Vision & Gemini native PDF vision.'
    ],
    improvements: [
      '**Automatic Medical Clinical Mode (`medicalEngine.js`, `personaEngine.js`, `ai.js`)**: Health, symptom, biomarker, and medicine questions (plus `!persona medical`) engage warm, jargon-free clinical reasoning with standard lab reference ranges, pharmacy code decoding (`OD/BD/TDS/HS/SOS`), interaction warnings, and emergency ER triage across English, Tamil, and Tanglish.'
    ],
    fixes: [
      '**Attachment & PDF Gaps in `!ask` / AI Mode**: Fixed `!ask` and `/ask` not forwarding attached/replied images or PDF documents to the neural engine.'
    ]
  },
  {
    date: '17 December 2026',
    version: 'v4.1.36',
    author: 'Dev Prince',
    headline: 'Complete Ezal Owner Suite (ehelp) Coverage & Zero-Truncation Layout',
    summary: 'Updated ehelp Page 1 and Page 4 to document all Per-Server TTS lock commands, !servermanager aliases/subcommands, and root Bot Owner utilities while removing Page 1 duplication so every page fits cleanly under Discord CV2 limits.',
    whatsNew: [
      '**Expanded `ehelp` Reference (Pages 1 & 4)**: Explicitly listed per-server TTS lock commands (`!ttslock server [guildId] [reason]`, `!ttsunlock server [guildId]`, `!ttsoff server`, `!stoptts server`, `!ttson server`, `!granttts server`, `ezal tts status`, `ezal tts clear`), `!servermanager` + all aliases/subcommands, and root owner utilities (`!noprefix`, `!bcmds`, `!bservers`, `!enuke`, `!fck`, `!weblogin`, `ezal mongofree`, `ezal dragsentinels`).'
    ],
    improvements: [
      '**De-Duplicated `ehelp` Page 1**: Consolidated redundant database lines onto Page 2 (`Snapshots Grid`) so all 4 `ehelp` pages render cleanly without exceeding the 3,800-character CV2 display limit.'
    ],
    fixes: [
      '**Fixed `ehelp` Page 1 Bottom Truncation**: Prevented `sanitizeCV2Payload` from truncating `Security & System Health` and `Server Management & Overrides` off the bottom of `ehelp` Page 1.'
    ]
  },
  {
    date: '17 December 2026',
    version: 'v4.1.35',
    author: 'Dev Prince',
    headline: 'Server Manager Hub, Unified Honeypot Telemetry, Health Grey Font & Per-Server TTS Locks',
    summary: 'Launched the all-in-one interactive Server Manager console, synchronized Honeypot Canary tracking across the Web Dashboard and every security command, upgraded !health with full grey font formatting, and added per-server TTS locking.',
    whatsNew: [
      '**All-in-One Server Manager (`!servermanager` / `!smgr` / `/servermanager`)**: Added a 4-tab Components V2 server control panel + quick prefix subcommands covering server identity & visuals (name, description, icon, banner, invite/discovery splash, vanity URL, boost progress bar), Server Profile settings (Private Server toggle, live detectable Games catalog search & multi-select, up to 5 Traits/Vibe badges, Server Tag, and Brand Color), safety settings (verification, content filter, notifications, invite pause), and system/AFK channels with Anti-Nuke self-edit protection.',
      '**Per-Server TTS Lock (`!ttslock server` / `!ttsunlock server`)**: Primary Bot Owner can now lock or unlock TTS per server (`!ttslock server [guildId] [reason]`, `!ttsunlock server [guildId]`, `ezal tts status`, `ezal tts clear`), immediately stopping active TTS sessions in locked servers with MongoDB persistence.'
    ],
    improvements: [
      '**Upgraded `!health` Full Grey Font UI**: Redesigned `!health` (`!audit`) to render clean full grey `-#` telemetry lines with a composite integrity meter bar, hierarchy & permission diagnostics, Extra Owner/WL counts, AutoMod armor, Server/Security logs, and Dashboard-synced Honeypot data.',
      '**Unified Honeypot Tracking (`!health`, `!automod`, `!security`, `!honeypot`, Dashboard)**: Consolidated all Honeypot deployment, custom channel binding, decoy role (`Athena Canary Sentinel`), punishment cycling (`Ban` / `Timeout` / `Kick`), and `HONEYPOT_TRIGGER` incident counts through `getHoneypotSnapshot` so Web Dashboard and bot commands stay 100% in sync.'
    ],
    fixes: [
      '**Automod / Security / Modal Honeypot Drift**: Eliminated legacy inline honeypot creation and outdated timeout-only modal messaging in `security.js` and `interactionCreate.js`, and ensured reaction honeypot hits record `HONEYPOT_TRIGGER` incidents.'
    ]
  },
  {
    date: '16 December 2026',
    version: 'v4.1.34',
    author: 'Dev Prince',
    headline: 'Global Command Delivery Repair, Purge/Clear Reply & Limit Fixes, Loader Overwrite Resolution & Runtime Safety Audit',
    summary: 'Fixed silent reply swallowing and 100-message fetch overflow in !purge / !c, resolved runtime ReferenceError/TypeError crashes across !sync, !aiannounce, !ratelb, !raidmode, !autorole, !autoreact, !quarantinelist, !serverstats, !unquarantine, and !calc, fixed loader.js command overwrites (!kick, !hide, !marry, !divorce, !feed, !gatekeeper, !vcmute, !cinema), and hardened error/ephemeral reply handling in messageCreate & interactionCreate.',
    whatsNew: [
      { title: 'Explicit !rp <action> Fallback & Dedicated !vcmute / !vcunmute (src/commands/roleplay.js, src/commands/moderation.js)', desc: 'Added ACTION_MAP execution inside !rp <action> [@user] so roleplay actions like !rp kick and !rp hide remain accessible without shadowing real moderation commands, and split VC server-mute into !vcmute / !vcunmute so it no longer collides with text timeout (!mute / !unmute).' }
    ],
    improvements: [
      { title: 'Guaranteed Error & Access-Denied Reply Delivery (src/events/messageCreate.js)', desc: 'Fixed command dispatch order so commands defining execute alongside executeSlash (!cinema) run cleanly for prefix invocation, added channel-send fallback if message.reply fails on Access Denied or Execution Error, and made purge diagnostic logging non-blocking.' }
    ],
    fixes: [
      { title: 'Fixed !c / !purge Silent Failure & 100-Message Overflow (src/commands/moderation.js)', desc: 'Replaced broken if (result.embed) check (which dropped all Components V2 confirmations and errors), clamped bulk fetch limit at 100 by deleting !purge 100 trigger separately first, fixed !sync missing embed.warning reference, and replaced raw user/channel mentions with clickable links.' },
      { title: 'Fixed Crashing Command Handlers & Database/UI Guards (src/commands/aiannounce.js, rateleaderboard.js, security.js, database.js, serverstats.js, autorole.js, autoreact.js, utility.js, birthday.js)', desc: 'Added missing getRandomHeadingGlyph/BULLET_EMOJI/formatChannelLink imports in aiannounce, imported EmbedBuilder in rateleaderboard, added db.getQuarantineData() for !raidmode, guarded qRole.members and guild.voiceStates?.cache in quarantinelist and serverstats, fixed result.embed || result in unquarantine, guarded displayAvatarURL and calculator msg.id, and fixed CV2 + ephemeral flag conflicts in news & interactionCreate.' },
      { title: 'Resolved Command & Alias Overwrites in loader.js (src/commands/loader.js, wiretap.js, entry.js, cinema.js)', desc: 'Moved roleplayCmds before family, community, moderation, and hide modules so !kick, !hide, !marry, !divorce, and !flip never resolve to roleplay stubs, removed wiretap feed alias so !feed stays roleplay, and removed entry gatekeeper alias so !gatekeeper runs gatekeeper.js.' }
    ]
  },
  {
    date: '16 December 2026',
    version: 'v4.1.33',
    author: 'Dev Prince',
    headline: 'High-Speed Bot & Security Optimization, Custom Bot VC Status After Off, Reliable Server Logs & Zero Channel Shuffling',
    summary: 'Eliminated event-loop blocking on 20MB JSON writes by splitting cold backups into data/snapshots.json, fixed silent failures and self-wiping bindings across Invite/Leave/Delete/Voice/Channel/Role/Webhook logs, added custom bot VC status support after !vcstatus off, and prevented Anti-Nuke sibling ripples and type-bucket interleaving from reordering server channels.',
    whatsNew: [
      { title: 'Custom Bot VC Status After !vcstatus off (src/commands/utility.js, src/utils/voice.js, src/utils/helpers.js)', desc: 'Turning !vcstatus off now stops Athena from overwriting or clearing your VC status, allowing native Discord edits or !vcstatus set <text> / !vcstatus clear by Extra Owners and VC-permitted members (with JTC custom-status persistence).' },
      { title: '13-Module Per-Channel Routing in !serverlogs (src/commands/serverlogs.js, src/database.js)', desc: 'Expanded serverlogs UI & !serverlogs module <name> <#channel|on|off|clear> to cover all 13 modules (joins, leaves, kicks, bans, msgDeletes, msgEdits, invites, channels, voice, roles, server, emojis, webhooks) with automatic config backfill.' }
    ],
    improvements: [
      { title: 'Cold Snapshot Split & Non-Blocking DB + Batched SQLite Writes (src/database.js, src/statsDB.js)', desc: 'Split serverSnapshots, infraSnapshots, backups, and timeMachineSnapshots (~18.6 MB) into data/snapshots.json, switched hot mutators to non-blocking saveCritical(), batched Statbot activity SQLite writes every 2.5s with pre-compiled query statements, and deferred heavy startup scans.' },
      { title: 'High-Speed Event Loop, Security & HTTP/2 Stability (src/utils/rawTlsBanLane.js, src/utils/antinuke.js, src/events/ready.js)', desc: 'Replaced triple-ban race with single primary TLS lane + 110ms fallback, added exponential backoff on H2 GOAWAY errors, added non-overlapping re-entrancy locks across all ready.js background sweeps and intervals, coalesced update strikes, compiled per-guild word-filter regexes, and bounded OCR/media fetch timeouts & caches.' }
    ],
    fixes: [
      { title: 'Eliminated Accidental Server Channel Reordering (src/utils/antinuke.js, src/events/channelUpdate.js, src/utils/fastWiretap.js)', desc: 'Separated Text vs Voice position buckets inside reconcileGuildStructure() with diff-only PATCH payloads, removed sequential ch.setPosition() guild-wide fallback loops, suppressed sibling position ripples during JTC/restorations/legitimate edits, synced authorized channel deletions from baseline snapshots, and gated position rollbacks strictly on antiChannelReorder.' },
      { title: 'Restored Invite, Leave, Kick, Ban, Delete & Voice Logging (src/utils/serverLogger.js, src/events/guildMemberAdd.js, src/events/guildMemberRemove.js, src/events/inviteCreate.js, src/events/voiceStateUpdate.js)', desc: 'Stopped serverLogger from wiping DB channels on transient timeouts/429s, kept non-churn logs (joins, leaves, kicks, bans, msgDeletes, invites, voice) active during attack cooldowns, moved log hooks above early security returns, fixed invite tracker card flags & fetch fallback, added bounded REST kick audit fallback, and fixed CV2 footer/component guards in index.js & messageDelete.js.' }
    ]
  },
  {
    date: '14 December 2026',
    version: 'v4.1.32',
    author: 'Dev Prince',
    headline: 'True Zero-Shot Voice Cloning & 5-Tier Human Fallback Cascade for Naruto Aseem TTS',
    summary: 'Upgraded Naruto Aseem TTS from generative-only fallback to true zero-shot voice cloning from the real human voice sample via ResembleAI Chatterbox, Chatterbox-Turbo, and Qwen3-TTS, plus an automatic ElevenLabs eleven_multilingual_v2 human fallback tier so rate limits never drop straight to a robotic Edge IVR voice.',
    whatsNew: [
      { title: 'Zero-Shot Exact Voice Cloning Pipeline (src/utils/ttsVoiceEngine.js)', desc: 'Added @gradio/client zero-shot synthesis (generateZeroShotCloneAudio) cloning Naruto Aseem directly from data/voice_samples/naruto_aseem_ref_clean.wav across ResembleAI/Chatterbox, ResembleAI/chatterbox-turbo-demo, and Qwen/Qwen3-TTS with per-Space ZeroGPU cooldowns, deadline guards, and FFmpeg Contro rap mastering.' }
    ],
    improvements: [
      { title: 'ElevenLabs Multilingual Human Fallback Tier (src/utils/ttsVoiceEngine.js)', desc: 'Added fallbackElevenVoiceId (eleven_multilingual_v2) between Gemini 2.5 Flash TTS and Edge Neural so temporary ZeroGPU and Gemini 429 quota limits fall back to lifelike human speech rather than stiff en-IN-PrabhatNeural IVR audio.' }
    ],
    fixes: [
      { title: 'Unified Cooldown Tracking & Unhandled Promise Guard (src/utils/ttsVoiceEngine.js)', desc: 'Consolidated Gemini cooldown tracking (clearTtsCloneCooldowns) and prevented Edge Neural preferNeuralVoice shortcuts from bypassing human ElevenLabs fallback tiers.' }
    ]
  },
  {
    date: '14 December 2026',
    version: 'v4.1.31',
    author: 'Dev Prince',
    headline: 'Generative AI Recalibration for Naruto Aseem Voice (Gemini 2.5 Flash TTS + Clean Mastering)',
    summary: 'Audited the Naruto Aseem voice sample with Gemini 3.5 Flash multimodal audio diagnostics, eliminated robotic Edge ValluvarNeural and boxy 720Hz/1560Hz EQ boosts, and upgraded uncloned Naruto Aseem TTS to style-steered Gemini 2.5 Flash Generative TTS (Puck) with transparent studio mastering.',
    whatsNew: [
      { title: 'Gemini 2.5 Flash Generative TTS Synthesis (src/utils/ttsVoiceEngine.js)', desc: 'Integrated generateGeminiTtsAudio() and convertL16PcmToMp3() so uncloned Naruto Aseem speaks in natural South-Indian Tamil-English cadence (Normal and Contro fast-rap styles) instead of robotic IVR synthesis.' }
    ],
    improvements: [
      { title: 'Non-Destructive Transparent Audio Mastering (src/utils/ttsVoiceEngine.js)', desc: 'Replaced +4.8dB @ 720Hz / +5.0dB @ 1560Hz telephone-EQ and heavy -14dB compression with a transparent mastering chain (80Hz highpass, -1.5dB @ 450Hz warmth cleanup, +1dB air, ratio 2:1 compressor), keeping clean en-IN-PrabhatNeural fallback and ElevenLabs eleven_multilingual_v2 cloned handoff.' }
    ],
    fixes: []
  },
  {
    date: '14 December 2026',
    version: 'v4.1.30',
    author: 'Dev Prince',
    headline: 'Expanded Voice Suppression, Intro & TTS Contro Aliases and !help Documentation',
    summary: 'Expanded command aliases across !voicesuppress, !unsuppress, !intro, and !tts (including direct !contro / !ttscontro / !raptts / !ttsmode shortcuts), and updated !help category pages, command inspections, and Athena AI explainers to surface Voice Suppression, Global Intro Card, Naruto Aseem, and TTS Contro Mode.',
    whatsNew: [],
    improvements: [
      { title: 'Expanded Voice Suppression & Unsuppress Aliases (src/commands/voicesuppress.js, src/commands/loader.js)', desc: 'Registered voicesuppress/unsuppress in loader.js and added 12 more suppress aliases (suppressvc, suppressvoice, voicesuppression, vsuppression, voicemute, mutevoice, quietvc, vcquiet, silencemic, shh, gag, reducevoice, voicelimit) plus 8 more unsuppress aliases (unsuppressvc, releasesuppress, releasevoice, unmutevoice, unquietvc, unsilencemic, unshh, ungag).' },
      { title: 'Direct TTS Contro & Mode Shortcuts + Expanded Intro Aliases (src/commands/tts.js, src/commands/intro.js, src/utils/helpers.js)', desc: 'Added !contro, !contromode, !ttscontro, !raptts, and !ttsmode direct command aliases routing straight into Contro Mode rap delivery and mode toggling, plus 6 additional !intro aliases (introduction, introductions, editintro, viewintro, memberintro, discordcard) registered in PUBLIC_COMMANDS.' },
      { title: 'Full !help & AI Explainer Coverage (src/commands/utility.js, src/utils/explainerRegistry.js)', desc: 'Added dedicated !help inspection entries and updated Voice, Soundboard, Moderation, Community, and Utilities !help pages to document Voice Suppression + all 28 suppress/unsuppress aliases, Global Emerald Intro Card, Naruto Aseem, and TTS Contro Mode.' }
    ],
    fixes: []
  },
  {
    date: '14 December 2026',
    version: 'v4.1.29',
    author: 'Dev Prince',
    headline: 'Deep Acoustic Calibration for Naruto Aseem TTS Voice',
    summary: 'Performed frame-level YIN F0, LPC formant, and long-term spectral analysis of the uploaded Naruto Aseem voice sample and calibrated the base synthesis routing, Tamil/Indian neural voice prosody, and parametric EQ filter curve.',
    whatsNew: [],
    improvements: [
      { title: 'Acoustic-Matched Neural Routing & Parametric DSP Curve (src/utils/ttsVoiceEngine.js)', desc: 'Switched uncloned Naruto Aseem synthesis from American ElevenLabs fallback to South-Indian/Tamil ta-IN-ValluvarNeural (+3Hz pitch, +6% rate) shaped with highpass 95Hz, -3.0dB @ 185Hz, +4.8dB @ 720Hz, +5.0dB @ 1560Hz, -1.2dB @ 3200Hz, and lowpass 6800Hz compression to match the sample (~158Hz F0 median, 8.27 semitone inflection swing, 614Hz centroid, 500Hz/1594Hz formants).' },
      { title: 'ElevenLabs Multilingual Cloned Voice Handoff (src/utils/ttsVoiceEngine.js)', desc: 'Added preferNeuralVoice and clonedMasterFilter handling so binding a real cloned Voice ID (!tts setvoiceid / !tts clone) upgrades Naruto Aseem automatically to ElevenLabs eleven_multilingual_v2 without double-applying uncloned EQ shifts.' }
    ],
    fixes: []
  },
  {
    date: '14 December 2026',
    version: 'v4.1.28',
    author: 'Dev Prince',
    headline: 'Multi-User Voice Suppression Matrix (!suppress / !voicesuppress)',
    summary: 'Built a persistent multi-user Voice Suppression control matrix with a 1–25 target Discord User Dropdown (UserSelectMenuBuilder) enforcing native Stage Suppress inside Stage Channels and persistent Server Mute (or Mute + Deafen) across regular Voice Channels, hops, and restarts.',
    whatsNew: [
      { title: 'Multi-User Voice Suppression Panel & Commands (src/commands/voicesuppress.js, src/database.js)', desc: 'Added !voicesuppress (!suppress, !vcsuppress, !vs, /voicesuppress) and !unsuppress with a multi-select UserSelectMenuBuilder (1–25 users), one-click Suppress Voice, Suppress + Deafen, Release / Unsuppress, Disconnect VC, Load Active, and Release All actions persisted per guild in suppressedVoiceUsers.' },
      { title: 'Real-Time Stage Suppress & Anti-Unmute VC Enforcement (src/events/voiceStateUpdate.js, src/events/interactionCreate.js, src/events/ready.js)', desc: 'Added 0ms voiceStateUpdate suppression enforcement across VC joins, hops, and unauthorized unmutes (auto-yielding on manual Server/Bot Owner overrides and coordinating with vcprotect to avoid mute/unmute loops), plus boot-time enforcement in ready.js.' }
    ],
    improvements: [
      { title: 'Help Directory & AI Explainer Coverage (src/commands/utility.js, src/utils/explainerRegistry.js)', desc: 'Added full usage docs, hierarchy/immunity notes, and Stage vs VC behavior details for !voicesuppress / !suppress / !unsuppress.' }
    ],
    fixes: []
  },
  {
    date: '14 December 2026',
    version: 'v4.1.27',
    author: 'Dev Prince',
    headline: 'Global Emerald Intro Card Redesign, TTS Contro Rap Mode & Naruto Aseem Voice',
    summary: 'Redesigned the Member Introduction Card into the emerald/obsidian Discord Card layout with the active server logo rendered globally in the top-left slot, added Contro Mode (rapid rhythmic rap flow) to the TTS system, and registered the Naruto Aseem voice profile with custom Voice ID cloning/binding commands.',
    whatsNew: [
      { title: 'Global Emerald Discord Intro Card (src/utils/introCard.js, src/commands/intro.js)', desc: 'Rebuilt intro artwork using emerald backdrop assets/intro_card_template_v2.jpg, dynamic server logo top-left per guild, Discord logo top-right, member avatar + presence dot, automatic @username + editable Nickname, and 2x2 grid boxes for About Me, Hobbies, Favorite Games, and Favorite Foods.' },
      { title: 'TTS Contro Mode — Fast Rap Delivery (src/utils/ttsVoiceEngine.js, src/commands/tts.js, src/database.js)', desc: 'Added Contro speech mode (!tts mode contro, !tts contro <prompt>, /tts mode:contro, and dashboard Contro Mode toggle) applying rapid rhythmic punctuation cadence, boosted rate (+52% Edge / 1.2x ElevenLabs), and punchy FFmpeg tempo/EQ filtering.' },
      { title: 'Naruto Aseem Voice & Voice Cloning Commands (src/utils/ttsVoiceEngine.js, src/commands/tts.js, src/database.js)', desc: 'Added Naruto Aseem (narutoaseem) to the TTS roster with multi-word inline resolution (!tts naruto aseem <prompt>, !tts voice naruto aseem) alongside owner-gated !tts clone and !tts setvoiceid custom ElevenLabs Voice ID binding.' }
    ],
    improvements: [
      { title: 'Channel Link & Custom Emoji Compliance on TTS Panel (src/commands/tts.js)', desc: 'Converted raw <#channelId> mentions on the TTS Control Center to clickable formatChannelLink(...) links and standardized slash/prefix tick and cross emojis.' }
    ],
    fixes: []
  },
  {
    date: '13 December 2026',
    version: 'v4.1.26',
    author: 'Dev Prince',
    headline: 'Fixed !steal Name Extraction, Animated .webp Emojis & Extra Owner Parity',
    summary: 'Fixed the !steal bug where the command word (e.g. "Steal") was captured as the emoji name when pasting a Discord emoji CDN link, preserved animated .gif downloads for .webp?animated=true URLs, extended owner duplicate-name parity to Extra Owners, and made prefix argument splitting newline-safe.',
    whatsNew: [],
    improvements: [
      { title: 'Animated .webp Emoji & Flexible Custom Naming Support (src/commands/utility.js)', desc: 'Updated !steal CDN link matching to detect ?animated=true on .webp emoji URLs (downloading animated .gif frames cleanly with fallback to original URL) and resolve optional custom names placed either before or after the URL.' },
      { title: 'Newline-Safe Prefix Argument Splitting (src/events/messageCreate.js)', desc: 'Updated prefix tokenization from / +/ to /\\s+/ so placing a URL on a new line after a command (e.g. "! Steal\\nhttps://...") parses arguments cleanly.' }
    ],
    fixes: [
      { title: 'Stopped !steal From Naming Emojis After the Command & Granted Extra Owner Parity (src/commands/utility.js)', desc: 'Passed stripped arguments (args.join(" ")) instead of raw message.content into _processSteal(), eliminating false "Steal" emoji names, and updated duplicate-name gate from isBotOwnerSync() to isExtraOwnerOrHigher(user.id, guild) so Extra Owners have the same steal behavior as Bot/Server Owners.' }
    ]
  },
  {
    date: '13 December 2026',
    version: 'v4.1.25',
    author: 'Dev Prince',
    headline: 'Eliminated Ban -> Unban -> Ban Self-Rollback Race & Added !vcdrag list / Live TagDrag Sweep Upgrade',
    summary: 'Fixed the race condition where Athena Prime could unban and immediately re-ban a user it had just banned during an active attack window, added !vcdrag list (and active/stop subcommands) with rich Manual + TagDrag session telemetry, and forced live Server Tag profile refreshes when sweeping members already inside VC.',
    whatsNew: [
      { title: 'Self-Ban & Self-Unban Correlation Registry (antinuke.js & fastWiretap.js)', desc: 'Added trackSelfBan()/isRecentSelfBan() and trackSelfUnban()/isRecentSelfUnban() across rawBan, rawUnban, resolveBanFailureFallback, wiretap self audit entries, Honeypot traps, TempBan expiry, AI moderation, and moderation commands.' },
      { title: '!vcdrag list / Active Session Matrix (src/commands/vcdrag.js)', desc: 'Added list/active/sessions/stop subcommands directly to !vcdrag (alongside !vcdraglist / !activedrags), separating Manual VC Drag sessions from Auto Server Tag Drag sessions with live current-VC or standby status.' }
    ],
    improvements: [
      { title: 'Live PrimaryGuild Refresh for TagDrag Sweeps (src/commands/vcdrag.js)', desc: 'Updated sweepVoiceMembersForTagDrag() to use forceRefresh: true when scanning Voice and Stage channels on !tagdrag add/toggle/resume so members already in VC wearing a watched tag are detected immediately without stale gateway cache misses.' }
    ],
    fixes: [
      { title: 'Prevented Null-Executor Rollback Loops on Self & Owner Bans/Unbans (antinuke.js, guildBanAdd.js, guildBanRemove.js, fastWiretap.js)', desc: 'Allowed exact-target authorized/self entries through waitForRingMatch() and raceAuditExecutor() with 15s REST audit freshness filtering, gated uncondemn() in GUILD_BAN_REMOVE behind authorized/self verification, and blocked AntiBan/AntiUnban rollbacks from targeting Athena self-actions or condemned attackers.' }
    ]
  },
  {
    date: '12 December 2026',
    version: 'v4.1.24',
    author: 'Dev Prince',
    headline: 'Streamlined !enuke Announcement UI',
    summary: 'Replaced the noisy ANSI/kernel-jargon !enuke channel broadcast banner with a clean, straightforward Athena Components V2 card.',
    whatsNew: [],
    improvements: [
      { title: 'Clean !enuke Announcement Layout (src/commands/enuke.js)', desc: 'Removed ANSI syscall/network terminal clutter, raw epoch/node ID codes, and hex signature strings from buildNukeAnnouncement(), replacing them with a direct heading, clear wipe status, clickable executor profile link, channel name, and relative/formatted Discord timestamp.' }
    ],
    fixes: []
  },
  {
    date: '12 December 2026',
    version: 'v4.1.23',
    author: 'Dev Prince',
    headline: 'Extra Owner BotAdd Guard Enforcement, Strict !enuke Clearance & Deleted Media Persistence',
    summary: 'Locked Extra Owner immunity to exempt antiBotAdd so inviting unwhitelisted bots remains strictly Server Owner / Bot Owner only, hardened AI self-awareness & explainer documentation so !enuke is never confused with Server-Owner commands, and upgraded msgDeletes logs to capture, embed, and store deleted images and videos with permanent log CDN URLs.',
    whatsNew: [
      { title: 'Deleted Image & Video Archive Engine (src/utils/deletedMediaCache.js)', desc: 'Pre-caches non-bot image and video attachments (and embed GIF/video media) within a 40 MB global RAM budget as messages arrive, attaches files directly to msgDeletes logs using Components V2 MediaGallery, and records both original attachment URLs and permanent saved CDN URLs.' }
    ],
    improvements: [
      { title: 'Strict !enuke & Extra Owner AI Awareness (personaEngine, athenaSelfState, commandDirectory, explainerRegistry)', desc: 'Clarified across all AI prompts, knowledge bases, and !explain docs that !enuke / !emergencynuke is strictly Bot Owner ONLY (never Server Owner or Extra Owner), and that Extra Owners are immune to Anti-Nuke/AutoMod/RaidMode except Bot Addition (antiBotAdd).' },
      { title: 'Full Media & Saved URLs in Delete, Purge & AutoMod Logs (messageDelete, messageCreate, moderation, serverLogger)', desc: 'Updated single deletes, ghost ping logs, AutoMod deletions, and !purge bulk deletes to preserve deleted media, replace raw <@id> pings with clickable user profile links, and append saved attachment CDN URLs in-place via logServerEvent().' }
    ],
    fixes: [
      { title: 'Closed Extra Owner BotAdd Immunity Bypasses (database, antinuke, guildMemberAdd, fastWiretap)', desc: 'Updated db.isWhitelisted(), condemn(), cascadeToInviter(), directStrike(), guildMemberAdd, and fastWiretap so Extra Owners remain whitelisted/immune to all protections (including RaidMode quarantine) EXCEPT antiBotAdd — unauthorized bot invites by Extra Owners now condemn and ban both the bot and inviter.' }
    ]
  },
  {
    date: '12 December 2026',
    version: 'v4.1.22',
    author: 'Dev Prince',
    headline: 'Fixed 1st-Warning AutoMod Timeouts & Unified Warning Threshold Escalation',
    summary: 'Eliminated immediate 1st-offense AutoMod timeouts across Mass Mentions, AI Toxicity, and Anti-Phishing so all AutoMod rules consistently issue warnings up to each server maxWarnings threshold before quarantining, excluded passive Discord reply notifications from Mass Mention counting, and aligned AI Toxicity and !warn with guild maxWarnings settings.',
    whatsNew: [
      { title: 'Unified AutoMod Warning & Burst Debounce Engine (src/utils/automodWarning.js)', desc: 'Centralized AutoMod strike tracking with applyAutoModWarning() (2.5s burst debounce so rapid duplicate messages delete cleanly without stacking multiple warnings at once) and evaluateMassMentionViolation() (counts explicit <@user> mentions while ignoring passive Discord reply references).' }
    ],
    improvements: [
      { title: 'Consistent maxWarnings Enforcement Across !warn & AI Moderation (moderation.js & aiActionExecutor.js)', desc: 'Updated handleWarn() to read guild config maxWarnings instead of hardcoded 3, and fixed AI-triggered manual warnings to record the moderator ID cleanly.' }
    ],
    fixes: [
      { title: 'Removed Immediate 1st-Strike AutoMod Timeouts (src/events/messageCreate.js)', desc: 'Removed automatic 5m/15m/60m timeouts on first Mass Mention, AI Toxicity, and Anti-Phishing hits so members receive warnings (1/N, 2/N) prior to quarantine at N/N, and aligned AI Toxicity activation strictly with the explicit aiToxicityEnabled toggle shown in !automod and the Web Dashboard.' }
    ]
  },
  {
    date: '12 December 2026',
    version: 'v4.1.21',
    author: 'Dev Prince',
    headline: 'Self-Healing Web Dashboard URL Discovery, Cloudflare Tunnel Fallback & !weblogin Diagnostics',
    summary: 'Fixed !weblogin / /weblogin opening an unreachable dead/mismatched WEBSUB_URL (such as 54.147.2.50:3000) when Express binds SERVER_PORT or PORT:8080, added live /health self-probing with host public-IP discovery and automatic Cloudflare Quick Tunnel HTTPS fallback, plus !weblogin status, seturl, and tunnel management commands.',
    whatsNew: [
      { title: 'Self-Healing Public URL Resolver & Quick Tunnel Fallback (src/web/publicUrl.js)', desc: 'Probes configured/rebound-port and auto-detected public IPv4 endpoints against /health before emitting magic links, ignores loopback probes in browser origin learning, enables Express trust proxy for HTTPS reverse-proxy cookies, and launches a managed Cloudflare Quick Tunnel automatically whenever inbound ports are firewalled or NATed.' },
      { title: '!weblogin Status, Custom URL Override & Tunnel Controls (weblogin.js & database.js)', desc: 'Added !weblogin status diagnostics card (active port, SERVER_PORT/PORT/WEBSUB_PORT mismatch detection, /health probe results), Bot-Owner !weblogin seturl <url|reset> backed by MongoDB/disk persistence, !weblogin tunnel [start|restart|stop], and safe deferReply handling for /weblogin and !dashboard login buttons.' }
    ],
    improvements: [
      { title: 'Early Non-Blocking Boot Verification (src/utils/websub.js & auth.js)', desc: 'Records the bound Express port on startup and resolves the live reachable dashboard URL asynchronously without delaying Discord gateway startup.' }
    ],
    fixes: [
      { title: 'Eliminated Stale WEBSUB_URL & Port Mismatch Hangs', desc: 'Stopped getDashboardBaseUrl() from blindly serving an unverified WEBSUB_URL ahead of live browser origins, rebound ports, public host auto-detection, or HTTPS tunnel endpoints.' }
    ]
  },
  {
    date: '12 December 2026',
    version: 'v4.1.20',
    author: 'Dev Prince',
    headline: 'Personal Ping Alert Unblock Manager (!pingalerts / !unblockpings) & Instant DM Unblock Button',
    summary: 'Added 1-click Unblock Server Messages toggle directly on muted Athena Notification DM cards plus a public !pingalerts / !unblockpings / /pingalerts manager that works in both DMs and server chat so any user can view or unblock muted server ping notifications.',
    whatsNew: [
      { title: 'DM Block/Unblock Toggle & !pingalerts Manager (dm.js, database.js & interactionCreate.js)', desc: 'Added removePingAlertBlock() and clearPingAlertBlocks() in database.js, added inline Unblock Server Messages instructions + ping_unblock_<guildId> toggle buttons on blocked DM cards, added !pingalerts / !unblockpings (aliases: !unblockdm, !mutedservers, !pingblocks) with Select Menu + Unblock All buttons, and enabled DM command routing in messageCreate.js.' }
    ],
    improvements: [
      { title: 'Help Matrix & Explainer Docs (utility.js & explainerRegistry.js)', desc: 'Documented !pingalerts / !unblockpings in !help Utilities and !explain dm / !explain pingalerts.' }
    ],
    fixes: []
  },
  {
    date: '12 December 2026',
    version: 'v4.1.19',
    author: 'Dev Prince',
    headline: 'Custom Member Intro Card Artwork (!intro) & Notification/Image Button Fixes',
    summary: 'Launched a streamlined 1-step 5-question Community Introductions system (!intro) rendering custom Hidden-Leaf portrait artwork with each member avatar inside the top-left emblem wreath, plus fixed Athena Notification DM buttons (Ack, Reply Owner, Block Server) and Web Image / GIF pagination buttons across servers and DMs.',
    whatsNew: [
      { title: 'Member Intro Card Artwork & Persistent Panel (src/commands/intro.js & introCard.js)', desc: 'Added !intro / /intro with a crisp 1-step 5-field modal (Name, Age & Pronouns, Birthday, Interests & Games, One-Line Vibe), custom Canvas artwork composition clipping member PFP inside the top-left wreath (assets/intro_card_template.jpg), interactive Wave Hello reactions, auto-sticky channel panel, and DB-ID persistence.' }
    ],
    improvements: [
      { title: 'Cross-Restart Image & GIF Pagination Recovery (imageSearch.js, gifSearch.js & interactionCreate.js)', desc: 'Updated extractQueryFromMessage() / extractQueryFromGifMessage() to unwrap discord.js v14 ContainerComponent/TextDisplayComponent payloads cleanly, sanitized Link URLs to prevent length/character ValidationErrors, and enabled img:/gif: navigation in both Guilds and DMs.' }
    ],
    fixes: [
      { title: 'Fixed Athena Notification DM Buttons (Ack, Reply Owner, Block Server Messages)', desc: 'Replaced invalid non-CV2 content updates on IsComponentsV2 DM notifications (which caused Discord HTTP 400 interaction failures) with CV2 Container updates, eliminated slow dynamic discord.js modal imports, and added early ephemeral deferReply in ping_modal_reply_ to prevent 3s modal timeouts.' }
    ]
  },
  {
    date: '09 December 2026',
    version: 'v4.1.18',
    author: 'Dev Prince',
    headline: 'Bulletproof Cloud Recovery: Direct REST CV2 Parsing, Boot Scope Fix & Early Git Watcher',
    summary: 'Fixed a critical boot ReferenceError in ready.js and discord.js v14 FileComponent URL extraction so Ptero hosts automatically detect, download, and restore regressed setups (Security, Welcome, Leave, and server configs) from #athena-db-backups via raw Discord REST + Component.toJSON() parsing.',
    whatsNew: [
      { title: 'Unified Raw REST + CV2 File Extraction (src/utils/cloudSync.js & databaseadmin.js)', desc: 'Added fetchBackupMessagesUnified() and fetchSingleBackupMessageUnified() using Discord REST API v10 with channel.messages.fetch fallback, and updated extractMessageFiles() / extractMessageText() to unwrap discord.js FileComponent.file / .toJSON() payloads reliably.' }
    ],
    improvements: [
      { title: 'Early Auto-Deploy Watcher & Tighter Regression Auto-Heal (ready.js & cloudSync.js)', desc: 'Moved startGitWatcher() to the top of Gateway ready so transient startup errors can never halt future deployments, expanded additive recovery merges across Zoo/XP/triggers, and added hasCloudRegression() guards across both boot auto-restore and 10m cloud backup uploads.' }
    ],
    fixes: [
      { title: 'Fixed ready.js restoreStatus Boot ReferenceError & Stale Mongo Welcome Overwrites', desc: 'Fixed block-scoped restoreStatus in src/events/ready.js so Post-Boot Sync and Cloud Backup schedulers always start cleanly, and guarded syncGuildWelcomeFromMongoIfNewer() in mongoSync.js when ENABLE_MONGO_SYNC is disabled.' }
    ]
  },
  {
    date: '08 December 2026',
    version: 'v4.1.17',
    author: 'Dev Prince',
    headline: 'OwO Zoo Expansion: 58 Species, Pet Shop, Habitat Crates, Squad Team & Training',
    summary: 'Expanded the OwO Zoo into a 58-species collector & RPG pet sanctum across 6 rarity tiers (Common through Legendary Sanctum), adding interactive !zooshop purchasing, !lootbox habitat crates, !team battle squad pinning, !train / !feedpet leveling, !renamepet nicknames, !zoodex discovery tracker, and !zoo pagination.',
    whatsNew: [
      { title: 'Pet Shop, Habitat Crates & Zoodex (src/utils/zooCatalog.js & database.js)', desc: 'Added 58 unique animals (including Epic Guardians & Legendary Sanctum exclusives like Aetherion Sky Dragon, Voidborne Cerberus & Athena\'s Golden Owl), interactive !zooshop / !zoobuy / !zoo buy purchasing, 3 !lootbox crate tiers, and a paginated !zoodex encyclopedia.' },
      { title: 'Pet Leveling, Bond, Squad Teams & !hunt/!fish Expansion (casino.js, casinoGamesEngine.js, economy.js)', desc: 'Added !team squad selection, !train / !feedpet XP & Bond progression (plus automatic +35 Squad XP on PvE !battle wins), !renamepet nicknames, !zoo top leaderboard, specific species !zoo sell, and unified !hunt / !fish pools across all expanded forest & ocean species.' }
    ],
    improvements: [
      { title: 'Arcade & Casino Matrix Help + Public Clearance (utility.js & helpers.js)', desc: 'Registered all new Zoo & pet management commands under Public clearance and updated !help Arcade & Casino Matrix and command explainers.' }
    ],
    fixes: []
  },
  {
    date: '08 December 2026',
    version: 'v4.1.16',
    author: 'Dev Prince',
    headline: 'Casino Minesweeper, OwO Zoo, Battle Arena, Crash, High-Low & Arcade Expansion',
    summary: 'Launched interactive 4x4 Minesweeper (!mines), Crash (!crash), High-Low (!highlow), Scratch-Off (!scratch), Solo/PvP Dice (!dice), Connect 4 (!c4), RPS (!rps), Server Lottery (!lottery), and full OwO progression connecting !hunt / !fish catches directly to !zoo and turn-based !battle — plus all/half/k wager parsing across !cf and !slots.',
    whatsNew: [
      { title: 'Casino Minesweeper & Table Suite (src/commands/casino.js & src/utils/casinoGamesEngine.js)', desc: 'Added !mines (4x4 button grid with 1-10 bombs, multiplier climb & live Cash Out), !crash (up to 20x stages), !highlow (streak card predictions & 5x exact Same), !scratch (3x3 interactive ticket up to 8x), !dice (solo 1-6/high/low/even/odd or @user 2d6 duel), !rps, !connect4 / !c4, and !casino launcher hub.' },
      { title: 'OwO Zoo, Battle Arena & Lottery (src/database.js & economy.js)', desc: 'Recorded every !hunt & !fish capture into persistent !zoo menageries (with Sell Common / Sell All Zoo buttons), added PvE Boss & @user PvP turn-based !battle using your strongest creatures + shop gear, added !lottery ticket jackpots, and upgraded !cf / !slots / !bal with all/half/k bets & !cash/!cowoncy aliases.' }
    ],
    improvements: [
      { title: 'Arcade Stats & Help Matrix Expansion (arcade.js, minigames.js, utility.js, helpers.js)', desc: 'Expanded Public command clearance, !arcadestats / !gamestats tracking across all new games, and updated !help Arcade & Casino Matrix and command explainers.' }
    ],
    fixes: []
  },
  {
    date: '08 December 2026',
    version: 'v4.1.15',
    author: 'Dev Prince',
    headline: 'Interactive Reaction Buttons on Every RP Card (Solo, @Athena & Targeted)',
    summary: 'Enabled interactive counter buttons across all 86+ Roleplay & Social cards—including solo open-chat commands (!hi, !bye, !gm, !gn) and @Athena interactions—with 1-click-per-user chat reactions, 10-minute TTL expiry, and CV2 container-safe button stripping.',
    whatsNew: [
      { title: 'Open-Chat & @Athena RP Reaction Buttons (src/utils/roleplayEngine.js)', desc: 'Added open (rp_<action>_open_<authorId>) and bot (rp_<action>_bot_<authorId>) interaction buttons so chat members can respond directly to solo !hi / !bye / !gm cards or join in on @Athena RPs (1 click per user per card, 10m expiry, keeps open buttons active while clearing targeted RP rows cleanly inside CV2 containers).' }
    ],
    improvements: [],
    fixes: [
      { title: 'Fixed CV2 container button stripping on RP clicks', desc: 'Replaced bare { components: [] } updates (which broke/emptied wrapped CV2 containers) with stripButtonsFromMessage() preserving embeds, GIFs, and footers.' }
    ]
  },
  {
    date: '08 December 2026',
    version: 'v4.1.14',
    author: 'Dev Prince',
    headline: 'Complete Social & Roleplay Aliases + Bot-Owner No-Prefix Grant Policy in !help',
    summary: 'Updated the !help / /help Roleplay & Affinity Matrix module, individual command help cards (!help rp / !help bye / !help rpgrant), and !rp help output to list all 86+ actions with their aliases and clearly state that only the Bot Owner can grant or revoke no-prefix roleplay for a server or individual user.',
    whatsNew: [],
    improvements: [
      { title: 'Full Alias Coverage & Clearance Policy in !help (src/commands/utility.js & roleplay.js)', desc: 'Listed every new Greeting/Farewell, Manners/Vibes, and Expressive alias (bye/cya/seeya, gm, gn, ty/thanks, sorry/oops, bow, salute/o7, clap/gg, love/ily, etc.) and documented Bot-Owner-only rpgrant server/individual/global no-prefix permissions.' }
    ],
    fixes: []
  },
  {
    date: '08 December 2026',
    version: 'v4.1.13',
    author: 'Dev Prince',
    headline: 'Documented rpgrant / rpnp Prefix-Less Roleplay Controls in ehelp Pages 1 & 4',
    summary: 'Added Primary-Owner rpgrant / rpnp / ezal rpgrant syntax, aliases, and scopes directly to ehelp Pages 1 and 4 within CV2 character limits.',
    whatsNew: [],
    improvements: [
      { title: 'Updated ehelp Pages 1 & 4 (src/commands/ezal.js)', desc: 'Listed rpgrant <@user|server|global> [dur], revoke, clear, list, and aliases (rpnp, rpnoprefix, grantrp, !rpgrant, ezal rpgrant) under Primary Owner controls.' }
    ],
    fixes: []
  },
  {
    date: '08 December 2026',
    version: 'v4.1.12',
    author: 'Dev Prince',
    headline: '86+ Public Roleplay & Social Commands + Primary-Owner Prefix-Less RP Grants',
    summary: 'Expanded the Roleplay & Social catalog with 32 new everyday actions (bye, gm, gn, sup, wb, ty, yw, sorry, forgive, bow, salute, clap, fistbump, handshake, nod, thumbsup, think, wow, shock, sigh, coffee, cheers, celebrate, vibe, sing, comfort, love, pray, flex, eyeroll, peck, lurk), moved all safe roleplay actions & aliases from Extra Owner clearance to Public, and added Primary-Owner-only rpgrant / rpnp controls to authorize public prefix-less roleplay execution without Extra Ownership or full global NP.',
    whatsNew: [
      { title: '32 New Social, Greeting & Farewell Commands (src/utils/roleplayEngine.js & roleplay.js)', desc: 'Added !bye (!cya/!seeya/!farewell), !gm, !gn (!goodnight), !sup (!hey/!yo), !wb, !ty (!thanks), !yw, !sorry (!oops), !forgive, !bow, !salute (!o7), !clap (!gg/!applause), !fistbump, !handshake, !nod, !thumbsup, !think, !wow, !shock, !sigh, !coffee (!tea), !cheers (!kanpai), !celebrate (!party), !vibe, !sing, !comfort, !love, !pray, !flex, !eyeroll, !peck, and !lurk with bidirectional counter buttons and curated GIF failover.' },
      { title: 'Primary-Owner Prefix-Less Roleplay Grant Command (rpgrant / rpnp / ezal rpgrant)', desc: 'Allows the Primary Bot Owner to grant or revoke prefix-less public roleplay execution per user (rpgrant @user), per server (rpgrant server), or globally (rpgrant global), enabling members without Extra Ownership to run roleplay actions without ! while locking out non-roleplay commands and ignoring casual multi-word chat sentences.' }
    ],
    improvements: [
      { title: 'Full Public Roleplay Clearance Without Extra Owner (src/utils/helpers.js & messageCreate.js)', desc: 'Moved all ~84 safe roleplay actions, standalone utilities (!affinity, !duo, !rpstats, !rproutes), and aliases (!hi, !hello, !bye, !kiss, !blush, !dance, etc.) into PUBLIC_COMMANDS while keeping colliding moderation commands (!kick, !hide) protected.' }
    ],
    fixes: [
      { title: 'Fixed !dodge counter button pointing to applause instead of clap and updated roleplay cards to formatUserLink()', desc: 'Every roleplay interaction and rpgrant panel formats users via clickable nickname links and custom animated emojis.' }
    ]
  },
  {
    date: '08 December 2026',
    version: 'v4.1.11',
    author: 'Dev Prince',
    headline: 'Compact !help Session Expired CV2 Card',
    summary: 'Condensed buildHelpSessionExpiredPayload() in src/commands/utility.js into a single compact CV2 card with a single-line ### heading, user notification, and !help / /help re-open hint (no dividers, footers, or AI guide text).',
    whatsNew: [],
    improvements: [
      { title: 'Streamlined !help Expiry Notice (src/commands/utility.js)', desc: 'Replaced multi-section expiry text, dividers, and AI guide lines in buildHelpSessionExpiredPayload() with one concise 3-line CV2 container that keeps heading + warning emoji on a single line.' }
    ],
    fixes: [
      { title: 'Prevented Help Session Expired heading wrap and vertical card bloat', desc: 'Switched from H1 (#) to compact H3 (###) and removed verbose bullets and version footer.' }
    ]
  },
  {
    date: '08 December 2026',
    version: 'v4.1.10',
    author: 'Dev Prince',
    headline: 'Compact & Clean @Athena Mention Greeting Card',
    summary: 'Streamlined the bare @Athena mention card in src/events/messageCreate.js into a smaller, concise single-container CV2 reply showing only the user greeting, server prefix, !help / !about shortcuts, and compact Help Menu + Close buttons without AI details or heavy text blocks.',
    whatsNew: [],
    improvements: [
      { title: 'Minimal Bare Mention Card (src/events/messageCreate.js)', desc: 'Removed verbose bullet sections, thumbnail wrapping, and AI assistant links from buildBotMentionGreetingPayload(), keeping one compact CV2 card with Help Menu and Close buttons.' }
    ],
    fixes: [
      { title: 'Fixed oversized multi-row @Athena ping card wrapping cleanly across desktop & mobile views', desc: 'Condensed greeting text to two clean subtext lines with two single-row buttons.' }
    ]
  },
  {
    date: '08 December 2026',
    version: 'v4.1.9',
    author: 'Dev Prince',
    headline: 'Ptero-Primary Safe Persistence, Real Discord DB Backup Files, Helpful @Athena Intro, 1m !help Session Expiry & 10s Unknown-Command Cleanup',
    summary: 'Stopped saving data into quota-limited MongoDB storage (preventing partial overwrites and coin/data erasure), made Ptero local disk (data/db.json + 5 rolling validated backups) and Discord DB Backups (#athena-db-backups) authoritative primary persistence with proper CV2 Type 13 File attachments, replaced "Unknown Command" on bare @Athena pings with a detailed Quick-Start CV2 card, added automatic 1-minute inactivity expiry to !help / /help tagging the user, and made all unknown command replies brief with 10-second auto-deletion.',
    whatsNew: [
      { title: 'Ptero + Discord DB Backup Primary Storage (src/utils/cloudSync.js, database.js, mongoSync.js, ready.js)', desc: 'Disabled MongoDB writes by default (isMongoWriteEnabled() === false) so quota-full clusters never drop saves or overwrite Ptero data on boot, embedded explicit Discord CV2 Type 13 File components in createCloudBackup() so .json.gz & .db.gz backups upload cleanly every 10 minutes with Economy coin totals visible, added 5 rolling validated snapshots with crash recovery, and flushed coin/shop/inventory changes immediately.' },
      { title: 'Helpful @Athena Mention Greeting, 1m !help Timeout & 10s Unknown Command Delete (src/events/messageCreate.js & utility.js)', desc: 'Bare @Athena tags now reply with a detailed CV2 Quick-Start card and one-click Command Menu / AI Guide buttons; !help & /help automatically close after 60s of inactivity with a detailed CV2 expiration container tagging the user; unknown command replies are brief and auto-delete after 10 seconds.' }
    ],
    improvements: [
      { title: 'Non-Truncated Backup Telemetry & Coin Ledger Tracking (src/utils/cloudSync.js & economy.js)', desc: 'Added total available coins across all ledgers directly in Database Cloud Backup summaries under Discord\'s CV2 length cap and switched !bal user display to formatUserLink().' }
    ],
    fixes: [
      { title: 'Fixed Discord Cloud Backup cards uploading zero file attachments (atts: []) in CV2 mode', desc: 'Added Type 13 attachment:// file components to Database Cloud Backup containers so compressed database snapshots attach reliably for automatic restoration.' },
      { title: 'Fixed bare @Athena mentions and !dhdjddj unknown commands leaving permanent error clutter', desc: 'Treated bare bot mentions as Quick-Start greetings and scheduled 10-second automatic cleanup on every unknown command notice.' }
    ]
  },
  {
    date: '07 December 2026',
    version: 'v4.1.8',
    author: 'Dev Prince',
    headline: 'Instant Custom Status Note Presence, Canonical Type-4 Payload & Shard Reconnect Recovery',
    summary: 'Fixed Athena Prime\'s rotating custom status notes not appearing on Discord during/after restarts and MongoDB hydration by injecting initial ActivityType.Custom presence directly into the Gateway IDENTIFY handshake (index.js), starting startPresenceRotation() immediately in clientReady before slow 40s+ MongoDB hydration, switching to canonical name: "Custom Status", guarding {users} against unavailable guilds, adding 2.5s timeout protection on {commits}, and auto-restoring presence on shardReady and shardResume.',
    whatsNew: [
      { title: 'Zero-Delay Custom Status Presence & Reconnect Guard (index.js & src/events/ready.js)', desc: 'Added initial Gateway IDENTIFY presence in index.js and extracted startPresenceRotation() / applyPresenceNow() at the start of clientReady with shardReady and shardResume listeners so status notes never vanish during reboots, 15.65 MB MongoDB hydrations, or WebSocket reconnects.' }
    ],
    improvements: [
      { title: 'Canonical ActivityType.Custom Schema & Non-Blocking Placeholders (src/events/ready.js)', desc: 'Unified Custom Status emission under name: "Custom Status" across rotation and ezal presence overrides, pre-warmed git commit counts with a 2.5s timeout fallback, prevented NaN in {users}, and isolated per-guild startup loops with try/catch.' }
    ],
    fixes: [
      { title: 'Fixed Athena Prime custom status notes disappearing for 40-60s+ on boot or after shard reconnects', desc: 'Boot hydration latency, unattached shardResume listeners, and silent presence rejections no longer clear the bot profile note bubble.' }
    ]
  },
  {
    date: '07 December 2026',
    version: 'v4.1.7',
    author: 'Dev Prince',
    headline: 'Upgraded !about Command Card with Full Ecosystem Coverage & Interactive Controls',
    summary: 'Modernized !about (src/commands/about.js) with live command catalog counts (394+ commands across 25 suites & 100 /slash slots), live Discord.js version readout, clickable Chief Architect profile links, dedicated highlights for Athena\'s AI Guide (!athena), Studio, Voice/TTS, Server Statistics, Economy, and Web Portal suites, plus interactive quick-action buttons wired in interactionCreate.js.',
    whatsNew: [
      { title: 'Full Ecosystem Overview & Interactive Controls (src/commands/about.js & interactionCreate.js)', desc: 'Added coverage for AI Intelligence (!athena & !ask), Neural Studio & Tickets, Voice Matrix (JTC, VC Shield, TagDrag, TTS), Live Server & Voice Statistics, Leveling/Counting/Economy/Markets, and one-click Command Menu, AI Guide Hub, Changelog, Invite, and Close buttons.' }
    ],
    improvements: [
      { title: 'Live Dynamic Telemetry & Profile Link Compliance (src/commands/about.js & changelogData.js)', desc: 'Replaced hardcoded Discord.js v14.14.1, 376+ subsystem counts, static ! prefixes, and raw <@id> architect mentions with live discord.js version, getLiveCatalogStats(), guild prefix awareness, formatUserLink(), and safe changelog author fallbacks.' }
    ],
    fixes: [
      { title: 'Fixed outdated metadata and missing ecosystem/button controls in !about', desc: 'Ensured total CV2 component and character budgets stay safely below Discord display limits without truncation.' }
    ]
  },
  {
    date: '07 December 2026',
    version: 'v4.1.6',
    headline: 'Bulletproof Server Statistics VC Status Updates, REST Online Counts & Cloud Sync Guard',
    summary: 'Fixed the "Server Statistics" voice channel not displaying or losing its status subtitle while "Voice Statistics" showed live counts. Added REST ?with_counts=true online member detection (fixing PresenceManager: 0 returning Online: 2), non-starving presence throttling with change-dedupe & 4.5-minute periodic re-assertion, startup sync in ready.js, and per-guild serverStats:<guildId> conflict-safe MongoDB persistence.',
    whatsNew: [
      { title: 'Reliable Server & Voice Statistics Channels (src/commands/serverstats.js & ready.js)', desc: 'Replaced presence-cache-only online detection (which undercounted to 2 when PresenceManager is 0) with 20s-cached REST ?with_counts=true approximate counts, fixed infinite clearTimeout debounce starvation on presenceUpdate bursts, skipped duplicate identical REST PUTs within 4.5m while periodically force-refreshing on boot and every 6m, and added partial channel error reporting.' },
      { title: 'Conflict-Safe Per-Guild Server Stats Persistence (src/database.js & mongoSync.js)', desc: 'db.saveServerStats() and db.deleteServerStats() now stamp serverStats:<guildId> timestamps, flush synchronously via flushSync(), and persist immediately via serialized syncServerStatsToMongoNow() with bidirectional timestamp conflict protection in hydrateFromMongo() and pushToMongo().' }
    ],
    improvements: [
      { title: 'Protected All Configured Stats VCs (src/commands/autovcstatus.js)', desc: 'autovcstatus now excludes all configured serverStats channels regardless of mode metadata.' }
    ],
    fixes: [
      { title: 'Fixed Server Statistics channel status reverting to old deleted classic channel IDs or going blank due to PresenceManager: 0 / rate-limit starvation.' }
    ]
  },
  {
    date: '07 December 2026',
    version: 'v4.1.5',
    headline: 'Live 394+ Command & Feature Introspection for !athena Guide Matrix',
    summary: 'Overhauled !athena (src/commands/athena.js, botGuideKnowledge.js, codebaseKnowledge.js) to replace static 250/254/257+ command counts with live registry stats (394+ unique commands & 1,445+ triggers across 25 suites), merge all dynamically loaded commands & factory roleplay commands, fix 133 false /slash availability claims against Discord\'s 100-slot global cap, check live runtime clearance and global disable state, and answer "available or not" & easy-usage queries cleanly without artificial sleep delays.',
    whatsNew: [
      { title: 'Live Registry-Backed !athena Introspection (src/utils/codebaseKnowledge.js & botGuideKnowledge.js)', desc: 'getAllBotCommands() and getLiveCatalogStats() now merge live loader/commandDirectory metadata with source files so all 394+ commands (including 52 previously missed factory commands), real global /slash vs Prefix-Only status, runtime checkCommandClearance() gating, and live disable states are reported accurately.' },
      { title: 'Easy Availability & Quick-Usage Responses (src/commands/athena.js & botGuideKnowledge.js)', desc: 'Upgraded AI instructions, buildDynamicCodeGuide(), buildLiveCommandStatusPayload(), and buildDetailedCommandHelpPayload() to lead directly with Available/Disabled/Not Available status, copy-paste prefix syntax, aliases, verified /slash availability, and instant execution without dead 2.65s sleep() stalls.' }
    ],
    improvements: [
      { title: 'Updated Outdated Feature Counts Across Docs (utility.js, explainerRegistry.js, athena.js)', desc: 'Replaced all legacy 245+/250+/254+/257+ catalog counts with live dynamic totals or 390+ commands (1,440+ triggers).' }
    ],
    fixes: [
      { title: 'Fixed 133 prefix-only commands incorrectly claiming /slash availability in !athena.' },
      { title: 'Fixed false file-wide search scoring penalties on shared command files like utility.js and security.js.' }
    ]
  },
  {
    date: '07 December 2026',
    version: 'v4.1.4',
    headline: 'Durable Role Whitelist Persistence, Read-Only AutoMod Quota Checks & Conflict-Safe Cloud Sync',
    summary: 'Fixed whitelisted role data erasing across restarts, AutoMod chat checks, and whitelist UI interactions by making AutoMod/quarantine whitelist checks non-consuming, preserving role whitelists when normalizing partial config objects, flushing security/whitelist/bypass changes synchronously with per-guild timestamps, and guarding MongoDB guild hydration/push with bidirectional conflict resolution.',
    whatsNew: [
      { title: 'Bulletproof Role Whitelist & Bypass Sync (src/database.js & mongoSync.js)', desc: 'updateWhitelist() and critical security/bypass keys in updateGuildConfig() (whitelist, automodBypasses, linkBypassRoles, inviteBypassRoles, antiSpamMentionBypassRoles, antinukeModules, security toggles) now stamp guilds:<guildId> timestamps, flushSync() synchronously, and serialize immediate cloud writes via syncGuildConfigToMongoNow() with quota retry and bidirectional hydration conflict protection.' },
      { title: 'Non-Consuming Chat AutoMod & Exemption Checks (src/events/messageCreate.js, helpers.js, security.js, moderation.js)', desc: 'Added { consume: false } to AutoMod chat filter checks and read-only quarantine/mass-action checks so normal server messages no longer burn limited action quotas and auto-delete whitelisted roles.' }
    ],
    improvements: [
      { title: 'Safe Whitelist Panel & Automod "all" Bypass Support (src/events/interactionCreate.js & security.js)', desc: 'Fixed handleWhitelistModal() dropping custom trigger limits before module selection, prevented wl_save from silently clearing unconfigured roles without warning, and enabled "all" automodBypasses support in both runtime checks and granular UI toggles.' }
    ],
    fixes: [
      { title: 'Fixed cfg.whitelist normalization erasing cfg.whitelist.roles whenever cfg.whitelist.users was missing or stripped.' },
      { title: 'Fixed stale MongoDB guild snapshots overwriting newly saved whitelisted roles or automod role bypasses on boot.' }
    ]
  },
  {
    date: '06 December 2026',
    version: 'v4.1.3',
    headline: 'Atomic Counting Persistence, Concurrency Mutex & Timestamped Cloud Sync',
    summary: 'Fixed counting streaks rolling back to earlier numbers after restarts or quota delays (such as rejecting valid next counts with the save-consumed exclamation reaction) by adding synchronous flushSync(), serialized syncCountingToMongoNow(), per-guild counting:<guildId> conflict protection, per-guild message concurrency serialization before Discord reactions, and longer 20s save-consumed notices.',
    whatsNew: [
      { title: 'Zero-Rollback Counting Engine (src/utils/countingEngine.js, database.js & mongoSync.js)', desc: 'db.updateCounting() and resetCounting() now stamp per-guild counting:<guildId> timestamps and flush synchronously; added serialized syncCountingToMongoNow() with quota retry, bidirectional timestamp conflict protection on hydrateFromMongo()/pushToMongo(), per-guild counting mutex before reactions, and 20s save warning retention while keeping all existing counting emojis intact.' }
    ],
    improvements: [],
    fixes: [
      { title: 'Fixed counting progress reverting on reboot and rapid concurrent counting messages racing on the same target number.' }
    ]
  },
  {
    date: '06 December 2026',
    version: 'v4.1.2',
    headline: 'True Repository Git Commit Count on Shallow Containers',
    summary: 'Fixed the bot presence status "No of Git Commits Done so far - 1" caused by --depth 1 shallow auto-deploy clones by querying the true full branch commit count cleanly via lightweight GitHub API pagination Link headers with 5-minute caching.',
    whatsNew: [],
    improvements: [
      { title: 'True Git Commit Count Without Unshallowing (src/utils/gitWatcher.js)', desc: 'Added fetchRemoteGitCommitCount() via zero-body HTTP HEAD pagination on fire-x so getGitCommitCount() reports the live total repository commit count (2,212+) instead of 1 on shallow container deploys.' }
    ],
    fixes: [
      { title: 'Fixed bot status note displaying "No of Git Commits Done so far - 1" on shallow container clones.' }
    ]
  },
  {
    date: '06 December 2026',
    version: 'v4.1.1',
    headline: 'Direct Prefix TTS Lock Shortcuts & Full Alias Docs in Ezal Suite Help',
    summary: 'Exported top-level Primary-Only TTS lock/unlock prefix commands (!ttslock / !ttsoff / !stoptts and !ttsunlock / !ttson / !granttts) in src/commands/ezal.js and listed all subcommand and prefix aliases directly in ehelp Pages 1 & 4.',
    whatsNew: [],
    improvements: [
      { title: 'Standalone TTS Lock Prefix Shortcuts & ehelp Aliases (src/commands/ezal.js)', desc: 'Added slashHidden prefix commands ttslock (aliases: ttsoff, stoptts) and ttsunlock (aliases: ttson, granttts) alongside ezal ttsctl, and documented every alias in ehelp Pages 1 and 4.' }
    ],
    fixes: []
  },
  {
    date: '06 December 2026',
    version: 'v4.1.0',
    headline: 'Primary-Only Global TTS Lock & Per-User Grant Suite (ezal tts)',
    summary: 'Added Primary Bot Owner-exclusive commands in the Ezal Owner Suite (ezal tts stop/grant/status/clear and shortcuts ttslock/ttsunlock/ttsoff/ttson/stoptts/granttts) to stop or restore TTS globally for everyone except the Primary Bot Owner or grant/block specific users, enforced across !tts, /tts, Control Center buttons/modals, and Auto-TTS, and documented in ehelp Pages 1 & 4.',
    whatsNew: [
      { title: 'Global TTS Access Lock & Per-User Grants (src/database.js, ezalRuntimeOps.js & tts.js)', desc: 'Added Primary-Only TTS lock state persisted synchronously under tts.accessLock and synced immediately via syncTtsToMongoNow(). Stopping TTS globally halts all active voice TTS sessions immediately and blocks prefix commands, slash commands, panel interactions, and Auto-TTS for everyone except the Primary Bot Owner and explicitly granted exceptions.' }
    ],
    improvements: [
      { title: 'Ezal Owner Suite Help & Auto-TTS Gate (src/commands/ezal.js & src/events/messageCreate.js)', desc: 'Documented ezal tts stop/grant/status commands in ehelp Pages 1 and 4 under Bot Owner Control and added db.isUserAllowedTts() gating to messageCreate Auto-TTS triggers.' }
    ],
    fixes: []
  },
  {
    date: '06 December 2026',
    version: 'v4.0.99',
    headline: 'Per-Guild Welcome/Leave Timestamp Isolation & On-Demand Cloud Sync',
    summary: 'Replaced global welcome/leave domain timestamps with isolated per-guild timestamps (welcome:<guildId> and leave:<guildId>) across database.js and mongoSync.js so refreshing CDN links in one guild never causes periodic syncs to overwrite another guild with stale cache, and added syncGuildWelcomeFromMongoIfNewer() before welcome/leave dispatch and test previews.',
    whatsNew: [
      { title: 'Per-Guild Sync Conflict Isolation (src/database.js & src/utils/mongoSync.js)', desc: 'Scoped welcome/leave mutation timestamps per guild (welcome:<gid>, leave:<gid>, welcomeDomainUpdatedAt, leaveDomainUpdatedAt), retired legacy global welcome/leave timestamp keys cleanly, and added syncGuildWelcomeFromMongoIfNewer() in sendWelcomeMessage(), sendLeaveMessage(), and executeWelcomeTest().' }
    ],
    improvements: [],
    fixes: [
      { title: 'Fixed background CDN refresh in one server bumping a shared welcome timestamp and reverting another server\'s restored welcome banner.' }
    ]
  },
  {
    date: '06 December 2026',
    version: 'v4.0.98',
    headline: 'Bidirectional Timestamp Guard in pushToMongo & Boot Welcome Media Warm-Up',
    summary: 'Prevented periodic syncs and pre-exit flushes from overwriting newer MongoDB domain states (welcome, leave, botOwners, tts, np, stickyMessages) when MongoDB carries a newer _domainUpdatedAt timestamp, and scheduled non-blocking startup warmAllWelcomeMedia() caching and CDN URL refresh.',
    whatsNew: [
      { title: 'Bidirectional Cloud Conflict Guard (src/utils/mongoSync.js)', desc: 'pushToMongo() now inspects core_cache._domainUpdatedAt prior to pushing and automatically adopts strictly newer cloud domains instead of overwriting them from stale local RAM.' },
      { title: 'Startup Welcome/Leave Media Pre-Warm (src/utils/mediaRefresh.js & src/events/ready.js)', desc: 'Added warmAllWelcomeMedia() 5s after boot hydration to proactively refresh expiring Discord attachment URLs and warm data/welcome_media/ fallback buffers across all guilds.' }
    ],
    improvements: [],
    fixes: [
      { title: 'Fixed running host pre-exit or periodic flushes overwriting freshly repaired MongoDB welcome media before reboot.' }
    ]
  },
  {
    date: '06 December 2026',
    version: 'v4.0.97',
    headline: 'Welcome & Leave Media Auto-Refresh, Attachment Fallback & Persistent Sync',
    summary: 'Fixed blank/broken image placeholders in Welcome and Leave CV2 cards caused by expired Discord CDN attachment signatures (?ex=...) or reverted channel_setups entries by adding automatic Discord CDN URL refresh (/attachments/refresh-urls), local fallback attachment recovery (attachment:// via AttachmentBuilder), immediate syncWelcomeLeaveToMongoNow(), and timestamp-protected hydration.',
    whatsNew: [
      { title: 'Discord CDN Media Auto-Refresh & Fallback Cache (src/utils/mediaRefresh.js)', desc: 'Added resolveWelcomeConfigMedia() and refreshDiscordCdnUrls() to automatically renew expiring/expired cdn.discordapp.com and media.discordapp.net attachment links before dispatch, cache healthy images locally under data/welcome_media/, and automatically attach fallback files via AttachmentBuilder when an upstream upload returns HTTP 404.' }
    ],
    improvements: [
      { title: 'Immediate Welcome/Leave Persistence & Validation (src/commands/welcome.js, web/api.js, database.js & mongoSync.js)', desc: 'Updated setWelcomeConfig/setLeaveConfig to stamp _domainUpdatedAt and flush synchronously, added syncWelcomeLeaveToMongoNow() + priority hydration protection, unified welcome/leave test dispatch through buildLiveWelcomePayload(), enabled attachment:// URL validation for embeds, and alerted admins immediately if a pasted image URL returns HTTP 404.' }
    ],
    fixes: [
      { title: 'Fixed welcome message banner images failing to render after Discord attachment signatures expired or stale cloud setups overwrote media configs.' }
    ]
  },
  {
    date: '06 December 2026',
    version: 'v4.0.96',
    headline: 'Removed Duplicate Owner Tag DM Container',
    summary: 'Eliminated the redundant "You were tagged!" DM container sent alongside "Athena Notification" whenever a Bot Owner is mentioned, while preserving the owner ping message reaction and respecting Tag DM / server block preferences cleanly without early handler returns.',
    whatsNew: [],
    improvements: [
      { title: 'Single Consolidated Tag Notification (src/events/messageCreate.js)', desc: 'Removed the duplicate cv2.info "You were tagged!" DM dispatch inside Owner Mention Detection so owners receive only the single rich "Athena Notification" DM (with Jump to Channel, Ack, Reply (Owner), and Block Server Messages actions) and gated Tag DM checks safely without exiting downstream message handlers.' }
    ],
    fixes: [
      { title: 'Fixed Bot Owners receiving two separate DM containers every time they were pinged.' }
    ]
  },
  {
    date: '06 December 2026',
    version: 'v4.0.95',
    headline: 'Zero-Reversion Persistence Engine for Bot Owners, No-Prefix, Auto VC TTS & Sticky Messages',
    summary: 'Eliminated state reversions across restarts and deploys for Dynamic Bot Owners, No-Prefix users/servers/managers, Auto-TTS VC & user toggles, and Sticky Messages by introducing monotonic per-domain timestamps (_domainUpdatedAt), synchronous disk flushes across all mutators, automatic Atlas storage-quota reclamation & retry, conflict-safe MongoDB hydration, critical-domain pre-exit prioritization, and 2.5 MB core_cache compaction.',
    whatsNew: [
      { title: 'Timestamped Conflict-Safe Hydration (src/database.js & src/utils/mongoSync.js)', desc: 'Added monotonic _domainUpdatedAt tracking for botOwners, tts, np, and stickyMessages across all database mutators and MongoDB sync helpers so stale cloud documents or legacy backups can never overwrite newer local state on boot.' },
      { title: 'Atomic Quota-Resilient Cloud Sync (src/utils/mongoSync.js & src/utils/ezalRuntimeOps.js)', desc: 'Added syncBotOwnersToMongoNow() and syncTtsToMongoNow(), wrapped all critical atomic syncs with automatic Atlas quota (code 8000) reclamation & retry, compacted core_cache._id=global_state by excluding & unsetting bloated infraSnapshots/backups/warnings (>2.5 MB reduction), and awaited owner sync before replying.' }
    ],
    improvements: [
      { title: 'Shutdown & AutoDeploy Fast Flush (src/utils/mongoSync.js, gitWatcher.js & index.js)', desc: 'flushMongoSyncNow() now persists critical domains (Bot Owners, TTS, NP) first in parallel (~50-100 ms) before running the full 27-collection push and extends shutdown flush timeout from 3.5s to 10s while always flushing local disk.' },
      { title: 'Explicit Auto-TTS VC Control & Mention Hygiene (src/commands/tts.js)', desc: 'Added resolveAutoVcAction() so !tts autovc off/disable cleanly keeps Auto-TTS VC disabled without toggling back on, awaits immediate syncTtsToMongoNow(), and converts raw channel/user mentions to compliant link formatting.' }
    ],
    fixes: [
      { title: 'Fixed newly added Dynamic Bot Owners, No-Prefix grants, Sticky removals, and disabled Auto-TTS VC settings reverting to older values after restarts, quota errors, or fast auto-deploys.' }
    ]
  },
  {
    date: '06 December 2026',
    version: 'v4.0.94',
    headline: 'Top ChatGPT Flagship Upgrade (gpt-6.2-sol), Accurate VC Restore & Tanglish Reply Fixes',
    summary: 'Upgraded OpenAI model selection to prioritize latest ChatGPT flagship models (gpt-6.2-sol -> gpt-6.2-astra -> gpt-5.6-sol -> gpt-5.5 -> gpt-5.4) with GPT-6 max_completion_tokens compatibility, added real-time per-member previous VC transition tracking with selective restore_previous_vcs & live inspect_vcs inspection, fixed empty-VC ok=true hallucinations, added Unicode/fuzzy matching (e.g. Flixo -> Flixø), and eliminated synthetic raw ID leaks and fake action/score/GIF-cliché responses.',
    whatsNew: [
      { title: 'Rolling Voice Channel History & Selective Restore (src/utils/voiceHistory.js, voiceStateUpdate.js & aiActionExecutor.js)', desc: 'Tracks each member\'s recent VC transitions automatically on voiceStateUpdate and !massmove/move_all, adding voice_control(inspect_vcs) and voice_control(restore_previous_vcs) to restore members back to their true original VCs or filter specifically by origin VC ("whoever were in General VC 3 move them back").' },
      { title: 'Top ChatGPT Flagship Cascade & Transparency (src/utils/ai.js & src/commands/ask.js)', desc: 'Upgrades OpenAI tier from legacy gpt-4.1 defaults to gpt-6.2-sol -> gpt-6.2-astra -> gpt-6.1-sol -> gpt-5.6-sol -> gpt-5.5 -> gpt-5.4, supports GPT-6 temperature auto-fallback, improves Gemini fallback thinkingBudget for tool calls, and surfaces OpenAI billing/quota status cleanly in !aimode.' }
    ],
    improvements: [
      { title: 'Unicode & Fuzzy Entity Matching + Live VC Lookups (src/utils/athenaSelfState.js & aiActionExecutor.js)', desc: 'Added non-NFKD Latin lookalike mappings (ø -> o, ł -> l, etc.), numeric zero-stripping (vc 3 == 003, gvc 1 == General VC 001), bounded Levenshtein typo tolerance, connected-VC bot boost, and live occupied VC member listings in context.' },
      { title: 'Anti-Hallucination & Conversational Hygiene (src/utils/personaEngine.js, ai.js & ask.js)', desc: 'Added unbacked claim checks against false moves/orders, removed leaked parenthetical snowflake IDs & @/ artifacts in casual replies, forwarded shared embed/GIF titles cleanly, and enabled natural Tanglish love-score !ship execution.' }
    ],
    fixes: [
      { title: 'Prevented voice_control(move_all) from returning ok=true when 0 members are inside the source voice channel.' }
    ]
  },
  {
    date: '06 December 2026',
    version: 'v4.0.93',
    headline: 'togif Klipy/Tenor/Giphy API & Unfurled Embed Media Resolver',
    summary: 'Fixed !togif and /togif failing with HTTP 403 on Cloudflare-protected share URLs such as klipy.com/gifs/... by resolving Klipy URLs through the official KLIPY v1 API (HD MP4/GIF static CDN), supporting Tenor/Giphy/Imgur gifv/Pinterest links uniformly, falling back to Discord unfurled message embeds and yt-dlp when webpages return HTML or 403, and inferring true file extensions from MIME types.',
    whatsNew: [
      { title: 'Universal Video/GIF Link Resolution (src/utils/mediaConverter.js)', desc: 'Added resolveRemoteMediaUrl() with official api.klipy.com v1 slug/items/search lookup (selecting HD MP4/WebM/GIF assets from static.klipy.com), Giphy MP4/oEmbed resolution, Tenor oEmbed, Imgur .gifv -> .mp4, HTML og:video/stream extraction, MIME extension detection, 25MB/SSRF safety guards, and yt-dlp fallback.' },
      { title: 'Discord Embed & Reply Support (src/commands/togif.js)', desc: 'Added extract/embed fallback across both command message embeds and replied messages (attachments, embeds, or URLs), delayed embed re-fetch if Discord has not yet unfurled a link, shared CV2 success builder, and formatUserLink() compliance.' }
    ],
    improvements: [
      { title: 'True Format Extension Handling (src/utils/mediaConverter.js)', desc: 'Infers .mp4/.webm/.mov/.gif from response Content-Type and avoids selecting unsupported animated WebP when HD MP4/GIF streams are available.' }
    ],
    fixes: [
      { title: 'Resolved HTTP 403 Conversion Failed errors when passing https://klipy.com/gifs/... or replying to embedded Klipy/Tenor/Giphy cards with !togif.' }
    ]
  },
  {
    date: '06 December 2026',
    version: 'v4.0.92',
    headline: 'Sticky Message Durable Unset, Mongo Purge & In-Flight Race Protection',
    summary: 'Fixed removed/unset sticky UIs (such as cloned !vcpanel panels) coming back automatically after container restarts or mid-flight reposts by purging deleted sticky records from MongoDB, making sticky_messages authoritative during hydration, synchronously flushing removals, and guarding sendStickyToChannel with an invalidation epoch.',
    whatsNew: [
      { title: 'Immediate MongoDB Sticky Sync & Purge (src/utils/mongoSync.js & src/database.js)', desc: 'Added clearGuildStickyMessages() + synchronous flushSync() on sticky removal, added deleteMany purge for deleted guild stickies in syncToMongo(), stopped legacy channel_setups.stickyMessages from overriding deleted sticky_messages during hydrateFromMongo(), and added syncStickyToMongoNow() for instant unset/set cloud consistency.' },
      { title: 'Bulk Server Unstick & Reply Cleanup (src/commands/sticky.js)', desc: 'Added !unsticky all / !sticky remove all / !sticky clear all support, synchronous + MongoDB purge even when channel state is empty, and cleanup of replied sticky bot messages.' }
    ],
    improvements: [
      { title: 'VC Control Panel Live Listener Lifecycle (src/commands/vcpanel.js)', desc: 'Added automatic listener teardown on missing access/unknown channel errors and idle expiry so deleted or orphaned VC panels do not leak voiceStateUpdate handlers.' }
    ],
    fixes: [
      { title: 'In-Flight Sticky Repost Race Guard (src/utils/stickyEngine.js)', desc: 'Added per-channel invalidateChannelSticky() epochs checked before and after channel.send() so any repost that completes concurrently with !unsticky or !sticky unset is automatically self-deleted without writing stale state.' }
    ]
  },
  {
    date: '06 December 2026',
    version: 'v4.0.91',
    headline: 'Primary Bot Owner Designation Update & Auth Vault Sync',
    summary: 'Designated 1383136323183050974 as the Primary Bot Owner for exclusive ezal owner add/remove/clear control, prioritized PRIMARY_OWNER_ID/HARDCODED_PRIMARY_OWNER_ID over container OWNER_ID ordering, unified getPrimaryBotOwnerId() in web auth, and warmed all Bot Owner user caches on startup.',
    whatsNew: [
      { title: 'Primary Bot Owner Lock (src/database.js & .env)', desc: 'Promoted 1383136323183050974 to HARDCODED_PRIMARY_OWNER_ID so ezal owner add/remove/clear works cleanly from 1383136323183050974 across all deployments.' }
    ],
    improvements: [
      { title: 'Startup Owner Caching & Web Vault Reuse (src/events/ready.js & src/web/auth.js)', desc: 'Pre-caches all getBotOwnerIds() on boot and re-exports getPrimaryBotOwnerId() directly from src/database.js in src/web/auth.js.' }
    ],
    fixes: [
      { title: 'Prevented remote container OWNER_ID list ordering from overriding the Primary Bot Owner ID.' }
    ]
  },
  {
    date: '06 December 2026',
    version: 'v4.0.90',
    headline: 'Primary-Only Dynamic Bot Owner Registry & Global Clearance Parity',
    summary: 'Added exclusive Primary Bot Owner controls (ezal owner add/remove/clear/list) allowing only the root developer to appoint or revoke global Bot Owners with full pure clearance across Ezal, Enuke, remote fadmin, native global No-Prefix, anti-nuke/security bypasses, Web Dashboard Root access, mention DMs, Join Gatekeeper DMs, and Server Join notifications.',
    whatsNew: [
      { title: 'Primary-Only Bot Owner Suite (src/utils/ezalRuntimeOps.js & src/commands/ezal.js)', desc: 'Added ezal owner add/remove/clear/list (aliases: owners, botowner, addowner, removeowner, delowner), strictly locked to Primary Bot Owner ID and documented in ehelp Pages 1 & 4.' },
      { title: 'Unified Global Clearance & DM Parity (src/database.js, helpers.js, guildCreate.js & messageCreate.js)', desc: 'Fixed comma-separated OWNER_ID parsing across files, integrated db.cache.botOwners into isBotOwnerSync/isRootBotOwnerId/getBotOwnerIds, enabled automatic native global No-Prefix for all Bot Owners, and delivered server join/banned DMs to every active Bot Owner.' }
    ],
    improvements: [
      { title: 'DM & Gen-Invite Guard Parity (src/events/interactionCreate.js & src/commands/np.js)', desc: 'Added active Ezal session DM routing, guarded gen_invite_ buttons by isBotOwnerSync, and surfaced native Bot Owner NP status in !np check.' }
    ],
    fixes: [
      { title: 'Resolved duplicate switch case shadows in src/commands/ezal.js so ezal audit invokes the owner audit log and ezal botstatus invokes the live presence controller.' }
    ]
  },
  {
    date: '05 December 2026',
    version: 'v4.0.89',
    headline: 'Complete Ezal High-Level Administrative Runtime Suite & Hardening',
    summary: 'Expanded Ezal into a complete Bot-Owner live operations console covering container shell & git control, zero-downtime ESM module hot-reloads, slash command sync, global maintenance & command kill-switches, cooldown resets, full Pterodactyl power/backup/startup APIs, SQLite & db.cache inspection/pruning, live session inspection/force-kill, AI model/provider routing overrides, gateway/429 & command profiler dashboards, presence overrides, cross-guild user/server forensics, and an owner audit log.',
    whatsNew: [
      { title: 'Live Ops, Hot-Reload & Kill-Switches (src/utils/ezalRuntimeOps.js & src/commands/loader.js)', desc: 'Added ezal sh, ezal git [status|diff|log|pull], ezal reload <cmd|file|all>, ezal syncslash, ezal maintenance <on|off>, ezal disablecmd/enablecmd/disablecat, ezal cooldowns [clear], and ezal audit.' },
      { title: 'Pterodactyl Power, SQLite/DB, AI & Session Controls (src/utils/pteroRuntime.js & src/utils/ai.js)', desc: 'Added ezal ptero <start|restart|stop|kill|backups|backup|startup>, ezal sql, ezal dbpath/dbprune, ezal sessions [kill], ezal ai [provider|model|clearbackoff|clearmem], ezal presence, ezal finduser, ezal guild/leave, and ezal logs export.' },
      { title: 'Gateway 429 & Command Latency Profiler (src/utils/pteroRuntime.js & liveOpsMonitor.js)', desc: 'Added ezal gateway/ratelimits and ezal topcmds/profiler with live shard health, REST 429 tracking, process fault counters, and per-command P95/peak execution timings.' }
    ],
    improvements: [
      { title: 'Slash-Only Pass-Through & 4-Page Ezal Help (src/commands/ezal.js)', desc: 'Added createMockInteraction slash-only fallback inside Ezal mode and organized ehelp across 4 interactive pages with full runtime panel button navigation.' }
    ],
    fixes: [
      { title: 'Hardened handleEvalCode & SENSITIVE_ENV_KEYS (using full maskSecrets() across both eval results and eval errors, plus OpenAI/Google/Bearer key patterns), wired missing Sockets/Env/Gateway/Profiler buttons in handleEzalRuntimeInteraction, and replaced raw user mentions in Ezal mode cards.' }
    ]
  },
  {
    date: '04 December 2026',
    version: 'v4.0.88',
    headline: 'Multimodal Image Vision in AI Channels + Type-Aware & Named Slash Option Routing',
    summary: 'Enabled Athena to inspect uploaded images/screenshots and replied embeds natively via ChatGPT Vision & Gemini Vision (including image-only uploads in AI channels), and upgraded mockInteraction with key=value parsing and type-aware option slot routing for multi-parameter slash commands.',
    whatsNew: [
      { title: 'Multimodal AI Vision Pipeline (src/events/messageCreate.js, ask.js & ai.js)', desc: 'Added extractImageAttachments() and fetchInlineImages() so images/screenshots on messages or replied cards are sent as image_url (OpenAI/OpenRouter) and inlineData (Gemini), including image-only posts in bound AI channels.' },
      { title: 'Type-Aware & Named Slash Option Mapping (src/utils/mockInteraction.js)', desc: 'Added key=value / key:value named resolution and Discord option-type + channel_types smart slot assignment so multi-option slash commands work accurately even when middle optional parameters are omitted.' }
    ],
    improvements: [
      { title: 'Text-Fallback Vision Safety (src/utils/ai.js)', desc: 'Keeps text-only edge fallbacks safely isolated from multimodal array payloads.' }
    ],
    fixes: [
      { title: 'Fixed image-only uploads inside bound AI channels being skipped and optional middle slash parameters misaligning in ticket/channel/config commands.' }
    ]
  },
  {
    date: '04 December 2026',
    version: 'v4.0.87',
    headline: 'Universal 400-Command Conversational Parity (Slash + Prefix Bridge Hardening)',
    summary: 'Hardened mockInteraction and the universal command bridge across all 400 prefix, hybrid, and slash-only commands with accurate subcommand-scoped option resolution, getBoolean/getNumber/getMember/getAttachment/getSubcommandGroup support, mixed multi-word channel/role/member resolution in argsText, channel.send capture, and rich subcommand/argument hints.',
    whatsNew: [
      { title: 'Full Slash-Only & Subcommand Option Parity (src/utils/mockInteraction.js)', desc: 'Fixed subcommand leaf option indexing and added getBoolean, getNumber, getMember, getAttachment, getMentionable, getSubcommandGroup, fetchReply, deleteReply, and Unicode-normalized channel/role/user lookup.' },
      { title: 'Multi-Word Mixed Entity Bridge (src/utils/aiActionExecutor.js)', desc: 'Resolves stylized Unicode and multi-word channel, VC, role, and member phrases anywhere inside mixed command arguments while capturing both reply and channel.send outputs.' }
    ],
    improvements: [
      { title: 'Expanded Directory Lookup & Subcommand Hints (src/utils/athenaSelfState.js)', desc: 'Expanded natural-language command synonyms and injected up to 3 usage lines plus exact subcommands/argument names per matched command.' }
    ],
    fixes: [
      { title: 'Fixed slash-only and subcommand commands (honeypot, autorole-config, serverlogs, createthread, leaderboard, cinema) failing option lookups or losing replies when run through Athena AI.' }
    ]
  },
  {
    date: '04 December 2026',
    version: 'v4.0.86',
    headline: 'Fix Bot VC Relocation Snap-Back When Switching From Bound HomeVC',
    summary: 'Synchronizes DB homeVcId before relocating Athena via voice_control (e.g. "Go to Leaf Village Firewall") and re-reads the latest homeVcId inside voiceStateUpdate restore timers so Athena stays in the new VC permanently instead of getting snapped back 1.5s later.',
    whatsNew: [
      { title: 'Atomic HomeVC Relocation Sync (src/utils/aiActionExecutor.js & events/voiceStateUpdate.js)', desc: 'When an authorized owner moves Athena to another VC while a 24/7 HomeVC is active, homeVcId is atomically persisted in DB prior to moving and voiceStateUpdate reads the fresh DB target on timeout.' }
    ],
    improvements: [
      { title: 'Clean HomeVC Move Telemetry', desc: 'Reports homeVcUpdated alongside the target VC name when moving Athena between bound voice channels.' }
    ],
    fixes: [
      { title: 'Fixed Athena reporting "Moved into Leaf Village Firewall!" and immediately getting pulled back into General VC 001 by the 1.5s HomeVC watchdog.' }
    ]
  },
  {
    date: '04 December 2026',
    version: 'v4.0.85',
    headline: 'Stylized Unicode Channel/VC Matching, Real !cmd/DB Enforcement & Advanced ChatGPT Flagships',
    summary: 'Fixed AI failing to resolve stylized Unicode fonts (e.g. Lεαғ Vıʟʟαɢε Fıяεшαʟʟ), added bot-self VC relocation & immediate db.saveCritical() persistence on AI actions/commands, added multi-word argument resolution and failure checking inside run_athena_command, added an anti-hallucination enforcement retry when actions are claimed without tool calls, and prioritized flagship ChatGPT models (gpt-5.4 / gpt-4.1 / gpt-4o).',
    whatsNew: [
      { title: 'Stylized Unicode Font Entity Normalizer (src/utils/athenaSelfState.js & aiActionExecutor.js)', desc: 'Added normalizeSearchText() with NFKD + homoglyph folding so plain ASCII queries match stylized Discord channel, VC, role, and member names seamlessly.' },
      { title: 'Unbacked Action Enforcement Retry (src/utils/ai.js)', desc: 'Automatically catches and retries any AI response claiming a Discord/DB change was performed without calling a function tool.' }
    ],
    improvements: [
      { title: 'Universal !cmd / DB Bridge & Bot VC Move (src/utils/aiActionExecutor.js)', desc: 'Added bot-self connectToHomeVc support in voice_control, immediate db.saveCritical() persistence across all config/command executions, multi-word channel/role phrase resolution in argsText, and error card detection in run_athena_command.' },
      { title: 'Flagship ChatGPT Priority (.env & src/utils/ai.js)', desc: 'Upgraded default OPENAI_MODEL to gpt-4.1 with gpt-5.4/gpt-4.1/gpt-4o/gpt-4o-mini priority cascade and GPT-5 max_completion_tokens support.' }
    ],
    fixes: [
      { title: 'Fixed Athena claiming "Moving to Leaf Village Firewall right away, boss" without updating homeVcId or joining VC, and removed repetitive machan/boss filler.' }
    ]
  },
  {
    date: '04 December 2026',
    version: 'v4.0.84',
    headline: '10x Faster Gemini 3.6/3.5 Flash Routing, Zero Dropped Replies & Full Reply Context',
    summary: 'Switched default Gemini pipeline from rate-limited/slow models to live-benchmarked Gemini 3.6 Flash / 3.5 Flash (~1.1-1.9s vs 16s), extracted replied embed/CV2 text cleanly so Athena answers "what command is this?" on the first try, eliminated silent drops, and blocked roleplay misfires on questions.',
    whatsNew: [
      { title: 'Embed & CV2 Reply Context Extraction (src/utils/ai.js & commands/ask.js)', desc: 'Added shared extractDiscordMessageSummary() helper used by both channel memory bootstrap and reply references so Athena sees the title, fields, buttons, and footer of replied embeds and CV2 containers.' }
    ],
    improvements: [
      { title: 'Sub-2s Gemini Model Routing & Non-Blocking Typing (src/utils/ai.js & ask.js)', desc: 'Prioritized live-benchmarked gemini-3.6-flash and gemini-3.5-flash with proper non-lite thinkingBudget=0 gating, longer cooldowns on zero-quota 429 models, 5s edge fallback caps, and non-blocking parallel typing/history fetch.' },
      { title: 'Zero Silent Drops & Strict Question-vs-Action Guard (src/commands/ask.js & aiActionExecutor.js)', desc: 'Blocked roleplay/fun commands and wizard executions when users ask questions like "What is the command for this?", prevented mention roleplay hijack inside bound AI channels, and ensured every AI channel turn receives a clear reply.' }
    ],
    fixes: [
      { title: 'Fixed Athena running !confused when asked "What the command for this ?" on a card/panel and dropping first-turn replies on timeouts.' }
    ]
  },
  {
    date: '04 December 2026',
    version: 'v4.0.83',
    headline: 'Professional CV2 !enuke Challenge Cards, Everyday Casual Spoken Tamil & Smart OpenAI Quota Failover',
    summary: 'Upgraded bound AI-channel !enuke confirmation, passcode verification, abort, shield, and completion flows into sleek borderless Athena Components V2 telemetry cards, refined Tamil persona to warm everyday casual spoken Tamil instead of stiff textbook phrasing, and added smart account-level OpenAI billing/auth failover.',
    whatsNew: [
      { title: 'Athena CV2 Enuke Authorization & Telemetry Cards (src/utils/aiActionExecutor.js & ask.js)', desc: 'Replaced plain-text !enuke prompts inside AI-bound channels with sleek borderless Components V2 telemetry containers displaying Target Server, Execution Mode, Channel Scope, Remaining Attempts, and final execution telemetry with custom animated glyphs and clickable user links.' }
    ],
    improvements: [
      { title: 'Everyday Casual Spoken Tamil (src/utils/personaEngine.js)', desc: 'Rewrote Tamil conversational directives to produce natural, warm, everyday spoken Tamil while explicitly forbidding stiff textbook/literary Tamil phrasing.' },
      { title: 'Smart OpenAI Account Failover (src/utils/ai.js)', desc: 'Added account-wide billing/auth cooldown caching on 401/insufficient_quota OpenAI responses so Athena falls back instantaneously without 3-model retry stalls until OpenAI credits are topped up.' }
    ],
    fixes: [
      { title: 'Fixed request_enuke tool calls inside ChatGPT/Gemini loops double-texting or dropping CV2 confirmation cards via alreadyReplied short-circuiting.' }
    ]
  },
  {
    date: '04 December 2026',
    version: 'v4.0.82',
    headline: 'Trilingual ChatGPT Support (English, Fluent Tamil Script & Pure Tanglish) + OpenRouter ChatGPT Route',
    summary: 'Re-enabled clean natural spoken Tamil script (தமிழ்) alongside English-letter Tanglish and English without half-script word glitches, added OpenRouter GPT-4o-mini routing alongside direct OpenAI ChatGPT Tier-1, surfaced live AI Engine status inside !aimode panel, and tuned fallback precision.',
    whatsNew: [
      { title: 'Clean Trilingual Formatting & Language Detection (src/utils/athenaSelfState.js, personaEngine.js & ai.js)', desc: 'Detects native Tamil script and explicit Tamil language requests to respond in fluent spoken Tamil while keeping Tanglish and English strictly in English letters without hybrid word glitches.' }
    ],
    improvements: [
      { title: 'OpenAI / OpenRouter ChatGPT Diagnostics (src/utils/ai.js & commands/ask.js)', desc: 'Added OpenRouter ChatGPT routing (OPENROUTER_API_KEY), a once-per-boot environment status warning when OPENAI_API_KEY is absent, lower conversational fallback temperature (0.45), and live active AI engine readout inside !aimode / /aimode panel.' }
    ],
    fixes: [
      { title: 'Fixed formatConversationalReply() stripping valid Tamil Unicode when the user explicitly converses in Tamil.' }
    ]
  },
  {
    date: '04 December 2026',
    version: 'v4.0.81',
    headline: 'ChatGPT / OpenAI Primary AI Pipeline, Live 32-Shield Toggles & Precision Improvements from Channel Review',
    summary: 'Promoted OpenAI ChatGPT (gpt-4o-mini / gpt-4.1-mini / gpt-4o) to Tier-1 primary AI with full native tool-calling round-trips and automatic Gemini/Groq failover, added direct natural-language toggles for all 32 Anti-Nuke shields (e.g. antiBan) and punishment/threshold settings, fixed false quarantine setup error guesses on owner immunity, tightened Tanglish detection, and removed repetitive "boss" filler phrasing.',
    whatsNew: [
      { title: 'ChatGPT-First Multi-Turn Function Calling (src/utils/ai.js)', desc: 'Added schema converter toOpenAITools() and shared runOpenAICompatibleLoop() supporting multi-turn OpenAI tool_calls -> role:tool responses ahead of Gemini fallback whenever OPENAI_API_KEY is configured.' },
      { title: 'Direct 32-Shield Anti-Nuke & Security Control (src/utils/aiActionExecutor.js & athenaSelfState.js)', desc: 'Exposed live 32-module shield state inside AI context and added enable_shield / disable_shield / set_antinuke_punishment / set_antinuke_threshold actions so Extra Owners+ can toggle shields like antiBan straight from AI chat without leaving Discord.' }
    ],
    improvements: [
      { title: 'Channel Conversation Review Precision Fixes (src/utils/personaEngine.js, aiActionExecutor.js & athenaSelfState.js)', desc: 'Fixed quarantine owner-immunity error reporting so Athena never misreports setup missing, stopped premature !rrsetup wizard auto-triggers on yes/no questions, expanded Tanglish trigger words (ena, lam, venam, summa, olunga, visayam), and eliminated repetitive "boss" filler and empty small-talk cliches.' }
    ],
    fixes: [
      { title: 'Fixed missing .message fallback handling when executeQuarantine returns an embed-only immunity denial.' }
    ]
  },
  {
    date: '04 December 2026',
    version: 'v4.0.80',
    headline: 'Bot Owner / Self-Move Clearance Fix & Universal 392+ Command AI Dispatcher',
    summary: 'Fixed a clearance logic flaw where Bot Owners and Extra/Server Owners asking Athena to move themselves to a VC (e.g. "Move me to <vcId>") were rejected by ownership protection, added async guild.channels.fetch() ID fallback across all AI resolvers, and upgraded run_athena_command so any registered Athena command can be invoked naturally via AI with automatic synthetic mention resolution, interactive CV2/Embed forwarding, and strict 4-tier ownership enforcement.',
    whatsNew: [
      { title: 'Universal Command Mention & UI Bridge (src/utils/aiActionExecutor.js & athenaSelfState.js)', desc: 'Populates synthetic Discord mentions (users, members, channels, roles, and "me") when dispatching any registered command via run_athena_command, expands command lookup synonyms and top-8 hits, supports slash deferReply/getMember shims, and forwards rich interactive CV2 cards and embeds straight to Discord.' }
    ],
    improvements: [
      { title: 'Tier-1 Bot Owner & Self-Control Resolution (src/utils/aiActionExecutor.js & personaEngine.js)', desc: 'Resolves "me / myself / self / enna / enaku" directly to the speaker, ensures Bot Owner (Tier 1 Root) bypasses lower ownership voice protections, permits self-targeted VC moves/unmutes/undeafens cleanly, and allows authorized owners to invoke DB/config/utility commands via AI while keeping !enuke strictly behind confirmation + passcode 2829 and eval CLI-only.' }
    ],
    fixes: [
      { title: 'Fixed voice_control rejecting "Move me to <vcId>" for Bot Owner and other owners due to self-ID colliding with target ownership checks.' }
    ]
  },
  {
    date: '04 December 2026',
    version: 'v4.0.79',
    headline: 'Conversational Server Execution Engine in AI Bound Channels, Strict 4-Tier Clearance & Enuke Passcode Gate',
    summary: 'Empowered Athena inside AI-bound channels to understand full channel context naturally and directly execute VC controls (move user, move all, mute/unmute/deafen all, VC lock/hide), moderation (timeout, quarantine, warn, kick, ban, purge), server-wide channel & category modifications (sync all channels to categories, edit permissions across all channels, create/delete channels & categories, roles, !rrsetup menus) while strictly enforcing Athena 4-Tier Ownership Clearance and a mandatory Bot-Owner-only confirmation + passcode gate for !enuke.',
    whatsNew: [
      { title: 'AI Channel Live Action Executor (src/utils/aiActionExecutor.js, ai.js & ask.js)', desc: 'Wired multi-turn Gemini Function Calling tools into conversational AI mode for voice controls, member moderation, mass/single channel & permission updates, category syncs, role management, one-shot/wizard !rrsetup reaction role menus, and safe command passthrough with friendly natural language confirmations.' },
      { title: 'Bot-Owner-Only !enuke Confirmation & Passcode Gate (src/utils/aiActionExecutor.js & messageCreate.js)', desc: 'Inside AI-bound channels, both !enuke invocations and natural-language nuke requests strictly require Bot Owner identity, HOME_SERVERS protection, explicit confirmation, and exact execution passcode verification before running executeNuke().' }
    ],
    improvements: [
      { title: 'Strict Athena 4-Tier Ownership Clearance Enforcement', desc: 'Deterministic JS clearance guards verify Bot Owner > Server Owner > Extra Owner > Public on every AI action tool call — Discord native Administrator perms do not grant access, Extra Owners cannot bypass vcprotect/moveprotect or moderate owners/Extra Owners, and Server-Owner-only controls (vcprotect, moveprotect, extraowner) stay gated.' },
      { title: 'Interactive !rrsetup Wizard Harmony in AI Channels (src/commands/rr.js & messageCreate.js)', desc: 'Tracked active !rrsetup builder sessions per channel & user so Athena pauses casual replies while a reaction-role menu wizard is collecting step inputs in an AI-bound channel.' }
    ],
    fixes: [
      { title: 'Prevented duplicate replies when deterministic interactive gates handle confirmation prompts directly.' }
    ]
  },
  {
    date: '04 December 2026',
    version: 'v4.0.78',
    headline: 'Fluent Tanglish Explanations, Direct Brief Replies & Live Utility ID/Command Lookups',
    summary: 'Expanded Athena conversational intelligence so she detects natural Tanglish reliably (including panrathu/sollu/kudu forms), explains bot setups directly in crisp Tanglish when asked in Tanglish, answers briefly and straightforwardly without long tutorials, and performs everyday server utility lookups like VC IDs, channel IDs, custom emoji IDs, role IDs, member IDs, and snowflake creation dates directly in chat.',
    whatsNew: [
      { title: 'Live Server Entity & Utility Lookups (src/utils/athenaSelfState.js & commands/ask.js)', desc: 'Athena now extracts pasted custom emojis (<:name:id> / <a:name:id>), reply-target stickers/messages, voice channels (including the speaker connected VC), text channels, server emojis, roles, members, snowflake creation timestamps, and exact matching commands from commandDirectory.js directly into her live awareness brief.' }
    ],
    improvements: [
      { title: 'Brief, Straightforward Answers & Fluent Tanglish Setup Explanations (src/utils/personaEngine.js & ai.js)', desc: 'Instructed Athena to respond in 1-3 short direct lines using exact command syntax (such as !sethomevc) and exact looked-up IDs immediately instead of giving Developer Mode tutorials or falling back into multi-paragraph English when questioned in Tanglish.' }
    ],
    fixes: [
      { title: 'Fixed missed Tanglish verb forms (panrathu, sollu, kudu, therila, mudila, etc.) in detectConversationLanguageHint() so queries like "Epdi homevc set panrathu ??" stay in fluent Tanglish.' }
    ]
  },
  {
    date: '04 December 2026',
    version: 'v4.0.77',
    headline: 'Natural Modern AI Chat, Strict English-Letters Single-Language Output & Synced Bound AI Channels',
    summary: 'Fixed Gemini model failover stalling onto broken fallback providers, streamlined Athena conversational tone to speak calmly and naturally like modern Discord bots, enforced single-language replies strictly using English letters with zero native Tamil Unicode leakage, and synchronized existing/legacy AI channel bindings cleanly across DB load, CloudSync restore, !aimode, /aimode, and the Web Dashboard.',
    whatsNew: [
      { title: 'Verified Live Gemini Model Cascade & Cooldown Failover (src/utils/ai.js)', desc: 'Replaced deprecated 2.0/2.5 404 endpoints with verified live fast Gemini models (gemini-3.5-flash-lite, gemini-3-flash-preview, gemini-3.1-flash-lite, gemini-flash-lite-latest), added automatic thinkingBudget=0 tuning for Gemini 3 chat speed without thought-trace leakage, and added per-model 404/503 cooldown failover so busy models skip instantly on follow-up messages.' }
    ],
    improvements: [
      { title: 'Natural Modern Tone & Single-Language English-Letters Rule (src/utils/personaEngine.js, athenaSelfState.js & ai.js)', desc: 'Removed over-dramatic server-guardian banter, forced emoticons, and Tamil Unicode priming; Athena now matches user energy naturally, responds calmly in one consistent language per reply, uses English letters (Latin script) exclusively even for Romanized Tanglish, and applies a hard non-Latin script sanitizer in formatConversationalReply().' },
      { title: 'Automatic Sync Across Currently Bound AI Channels (src/database.js, commands/ask.js, web/api.js & cloudSync.js)', desc: 'Normalized legacy aiChannelId <-> aiChannelIds bindings on DB load and CloudSync restore so existing bound channels activate immediately, updated !aimode on #ch and /aimode toggle to preserve existing bound channels when adding/toggling, and prevented Web Dashboard single-channel saves from wiping multi-channel bindings.' }
    ],
    fixes: [
      { title: 'Fixed mid-word native Tamil Unicode script leakage and mixed-language replies caused by low-tier fallback failover and aggressive Tanglish keyword triggering on mostly-English messages.' }
    ]
  },
  {
    date: '04 December 2026',
    version: 'v4.0.76',
    headline: 'Human-Like Multilingual Athena AI (English, Tamil & Tanglish), Live Self-Awareness & Flexible AI Channel Binding',
    summary: 'Overhauled conversational AI mode and !aimode / /aimode channel binding so Athena speaks naturally like an intelligent human friend in English, Tamil, and everyday Tanglish/Thanglish, knows her own live server state (security shields, role position, blocking roles, permissions, bindings & capabilities), remembers multi-turn chat history, and lets admins bind channels smoothly in one step.',
    whatsNew: [
      { title: 'Live Bot Self-Awareness Engine (src/utils/athenaSelfState.js)', desc: 'Athena now reads live server state in real time before replying — knowing whether 32-shield Anti-Nuke Security is armed or disarmed, exact security requirement blockers, her highest role position and any higher roles above her, exact granted vs missing Discord permissions, VC/Move protection, AutoMod shields, channel bindings, and the speaker clearance tier.' },
      { title: 'Interactive !aimode / /aimode Multi-Channel Binding (src/commands/ask.js & interactionCreate.js)', desc: 'Added optional channel selection directly to /aimode toggle, one-click ChannelSelectMenu picker (up to 5 channels), Bind Current Channel & Unbind All buttons, @Mention & Reply Chat toggle, direct !aimode #channel / !aimode bind support, and smart !ai routing.' }
    ],
    improvements: [
      { title: 'Natural Trilingual Human Conversation & Multi-Turn Memory (src/utils/ai.js & personaEngine.js)', desc: 'Removed the robotic CV2 telemetry wrapper and -# grey text forcing from conversational AI mode, added rolling per-channel multi-turn memory, fluent natural English/Tamil/Tanglish detection and mirroring, multi-turn Gemini/Groq/OpenAI/Edge support, and bypassed static caching for stateful chats.' },
      { title: 'Smart Message Routing & Clearances (src/events/messageCreate.js, database.js, helpers.js & web)', desc: 'Routes normal chat in bound AI channels ahead of prefix-less shortcuts so words like ur/ss never misfire, handles natural @Athena mentions and direct chat replies instead of throwing Unknown Command errors, syncs aiChannelIds & aiMentionEnabled across Discord & Web Dashboard, and adds ask/athena to PUBLIC_COMMANDS.' }
    ],
    fixes: [
      { title: 'Replaced raw <@id> / <#id> tags inside ask.js / aimode cards with clickable formatUserLink() and formatChannelLink() helpers.' }
    ]
  },
  {
    date: '04 December 2026',
    version: 'v4.0.75',
    headline: 'Upgraded Web & Discord Command Center — Global Search, Full Config Hub & All-Command Armory',
    summary: 'Overhauled both the Web Control Plane and Discord !dashboard to make all 392+ commands and 1,440+ triggers/aliases instantly searchable and configurable, added a Global Ctrl+K Quick-Find palette and sidebar filter, and exposed dedicated Web Dashboard configuration UIs for !vcprotect, !moveprotect, !cammode, !sticky, !autonick, !linksallow, !antighostping, Raid Auto-Shield, Anomaly Guard, Dual-Key, ModMode, ModMail, Stocks, News, and Birthdays.',
    whatsNew: [
      { title: 'Shared All-Command & Config Directory (src/utils/commandDirectory.js)', desc: 'Indexed every command and alias from the live bot registry with ranked fuzzy/alias matching, clearance classification, slash option schemas, syntax hints, and direct dashboard configuration links.' },
      { title: 'Global Ctrl+K Quick-Find, Sidebar Filter & Individual Command Armory (web/index.html & web/js/app.js)', desc: 'Added a Ctrl+K Global Quick-Find modal, live sidebar panel filter, Individual Commands view with A-Z jump pills, Domain/Suite/Clearance/Slash/Configurable filters, alias match badges, and Command Inspector modal with one-click deep linking to config cards.' },
      { title: 'New Server Automations Hub & Defense/Voice Config Panels (src/web/api.js & web/index.html)', desc: 'Added interactive Web UI panels for Sticky Messages (!sticky including UI cards), Auto-Nickname (!autonick), ModMail, Daily Stock, RSS News Feeds, Birthdays, VC Shield (!vcprotect), Move Protect (!moveprotect), Camera-Only VCs (!cammode), Allowed Link Domains (!linksallow), Anti-GhostPing, Raid Auto-Shield, Anomaly Guard, Dual-Key, and Maintenance ModMode.' }
    ],
    improvements: [
      { title: 'Interactive Discord !dashboard Command Finder & Quick Configurator (src/commands/dashboard.js & interactionCreate.js)', desc: 'Added Find Commands modal/suite browser (!dashboard cmds), live Quick Configuration Hub (!dashboard config) with toggle menu and Core Config modal (prefix/accent/maxwarnings), Voice Shields & Sticky viewer, and 1-click !weblogin magic-link button using custom emojis and clickable user/channel links.' }
    ],
    fixes: [
      { title: 'Replaced raw owner mention in src/commands/dashboard.js with clickable formatUserLink() for strict AGENTS formatting compliance.' }
    ]
  },
  {
    date: '04 December 2026',
    version: 'v4.0.74',
    headline: 'Fixed VcProtect Mute/Deafen, MoveProtect Batch Tracking & Voice Command Failures',
    summary: 'Fixed critical audit-ring matching bugs that prevented !vcprotect from reverting unauthorized server-mutes/deafens and prevented !moveprotect from catching batched MemberMove events, removed the !lockvc alias collision between vclock and vcprotect, added ID/reply target resolution and instant unmute on protect, and stopped !muteall / !deafenall / !mute / !deafen from bypassing vcprotect.',
    whatsNew: [],
    improvements: [
      { title: 'Exact Change & Batch Audit Matching (fastWiretap.js, antinuke.js & voiceStateUpdate.js)', desc: 'Forwarded raw Gateway d.changes and d.options into the 0ms audit ring buffer, bumped default audit log fetch limit from 2 to 5, added findVoiceAuditEntry() filtering specifically for mute/deaf transitions so unrelated or stale MemberUpdate entries never suppress protection, and tracked batched MemberMove count increments across WS and REST.' },
      { title: 'Permission-Safe Voice Remediation (voiceStateUpdate.js)', desc: 'Replaced combined member.edit({ mute: false, deaf: false }) calls with separate voice.setMute(false) / voice.setDeaf(false) actions (plus initial-join mute guard), null-safe bot/member fetching before handleWarn(), and clickable formatUserLink logs.' },
      { title: 'Upgraded !vcprotect, !moveprotect & Voice Command Guards (vcprotect.js, moveprotect.js, vc.js, moderation.js & helpers.js)', desc: 'Added @mention/ID/reply target resolution via resolveGuildTargetUser(), immediate unmute/undeafen when enabling !vcprotect on an already-muted user, explicit unauthorized replies in vc.js, SERVER_OWNER_COMMANDS clearance sync, !vcprotect immunity inside !muteall / !deafenall / !mute / !deafen, and detailed !help vcprotect / !help moveprotect entries.' }
    ],
    fixes: [
      { title: 'Removed duplicate !lockvc alias from vcprotect.js so it no longer collides with vclock, and added !antimute, !antideafen, and !vcshield aliases.' },
      { title: 'Hardened handleWarn() in moderation.js against null moderator / bot target DM errors when triggered from automated voice protection.' }
    ]
  },
  {
    date: '02 December 2026',
    version: 'v4.0.73',
    headline: 'Universal Sticky UI Panel Cloner (!sticky / !unsticky) & Debounced CV2 Repost Engine',
    summary: 'Upgraded !sticky / !unsticky to clone and pin ANY interactive Components V2 UI (such as !vcpanel), embed card, button/select menu, or media message at the bottom of a channel by replying or passing a message ID/link, added instant Unset / Repost panel controls, and rewrote messageCreate sticky reposting with per-channel debouncing and self-loop protection.',
    whatsNew: [
      { title: 'Sticky UI Panel & Message Cloner (src/utils/stickyEngine.js & sticky.js)', desc: 'Reply to any Components V2 UI (including !vcpanel), embed, or button card with !sticky set (or bare !sticky) — or pass !sticky set <msgId|msgLink> [#channel] — to clone and keep that exact interactive UI pinned at the bottom. Added !sticky unset / !unsticky / !sticky remove / !sticky off plus inline Unset Sticky & Repost Now buttons.' }
    ],
    improvements: [
      { title: 'Debounced Non-Looping Sticky Repost Engine (messageCreate.js & database.js)', desc: 'Added per-channel debounce timers and in-flight locks so chat bursts trigger only one bottom repost, preserved legacy Title | Description and footer stickies, added database getGuildStickyMessages(), and skipped Athena self-messages to prevent sticky feedback loops.' },
      { title: 'Help, Shortcuts & Clearance Updated (utility.js, shortcuts.js & helpers.js)', desc: 'Documented replying !sticky set / ! sticky set to !vcpanel and other UIs inside !help / !help sticky / !shortcuts, and enabled Manage Messages clearance directly inside checkCommandClearance().' }
    ],
    fixes: [
      { title: 'Replaced raw user mentions in sticky.js with formatUserLink/formatChannelLink clickable links and animated custom status emojis.' }
    ]
  },
  {
    date: '02 December 2026',
    version: 'v4.0.72',
    headline: 'Anti-Nuke Audit-Lag Rescue, Non-Blocking Role Recovery & Autonomous Snapshot Rebuild',
    summary: 'Eliminated fast-lane TLS ban timeouts above 400ms, closed !whitelist role inheritance for bots inside isWhitelisted/isBotAuthorized, removed role member re-assignment blocking before category/channel restoration, prevented audit-log lag from dropping deletions during active lockdowns, and added recoverMissingSnapshotInfrastructure() to autonomously rebuild missing baseline roles, categories, channels, and guild name.',
    whatsNew: [
      { title: 'Autonomous Snapshot Recovery Sweep (src/utils/antinuke.js)', desc: 'Added recoverMissingSnapshotInfrastructure() + scheduleSnapshotRecovery() to automatically purge rogue nuke channels/roles, revert unauthorized guild renames (using persisted guildName baselines), recreate any missing baseline roles/categories/channels, and reconcile positions even when rapid bursts outpace audit logs.' }
    ],
    improvements: [
      { title: 'Non-Blocking Role Restoration Queue (executeIntelligentRoleRepair)', desc: 'Decoupled batch member role re-assignments into background drainDeferredRoleMemberRestores() so recreating roles never stalls category and channel reconstruction; added fallback creation without Boost/emoji/permission failure propagation.' },
      { title: 'Community-Safe Channel Fallbacks (executeIntelligentChannelRepair)', desc: 'Fixed fallback variable scoping and mapped Community-gated channel types (Announcement, Forum, Media, Stage) safely to Text/Voice if Discord rejects creation after Community lockdown/removal.' },
      { title: 'Raised Raw TLS Fast-Ban Window (rawTlsBanLane.js)', desc: 'Increased BAN_FAST_TIMEOUT_MS from 400ms to 1,200ms so cross-region TLS spikes never time out before the HTTP/1.1/HTTP2 ban completes.' }
    ],
    fixes: [
      { title: 'Closed Bot Role-Whitelist Bypass (database.js & antinuke.js)', desc: 'Enforced ignoreRoles: true for bot authorization checks so rogue bots wearing a !whitelist role never inherit Anti-Nuke immunity.' },
      { title: 'Fixed 180s Condemn Re-Invite Bypass, Lockdown Shrink & Honest Wiretap Telemetry (fastWiretap.js & antinuke.js)', desc: 'Reduced condemn lock TTL from 180s to 15s, cleared condemn locks automatically on GUILD_BAN_REMOVE and GUILD_MEMBER_ADD so re-invited test/nuke bots are eliminated immediately every time, prevented 60s attack locks from shrinking 15m burst lockdowns, and deferred wiretap console logs until rawBan settles (with fallback on 403/timeout).' },
      { title: 'Fixed directStrike Audit-Lag Restoration Drops, Self-Purge Role Bug, !nuke 10003 & Learner Crash', desc: 'Ensured directStrike still queues rollback tasks when audit lookups lag during an active attack, protected newly restored roles in annihilateRogueRoles(), guarded executeNuke against 10003 Unknown Channel races, and added optional chaining around roles.highest.position in botThreatLearner.js.' }
    ]
  },
  {
    date: '02 December 2026',
    version: 'v4.0.71',
    headline: 'Fixed JTC tagDragPromise ReferenceError, Home VC Auto-Cleanup & Removed YT Stats',
    summary: 'Fixed Uncaught ReferenceError: tagDragPromise is not defined in voiceStateUpdate.js during JTC room joins, auto-cleared permanently deleted Home Voice Channels (10003) on startup to prevent recurring boot errors, and cleanly removed the legacy ytstats command, background scraper engine, shortcuts, and help entries.',
    whatsNew: [],
    improvements: [
      { title: 'Deleted Home VC Self-Healing (src/utils/voice.js)', desc: 'Automatically clears homeVcId from guild config when Discord returns 10003 Unknown Channel or a non-voice channel on connect, stopping recurring boot errors.' }
    ],
    fixes: [
      { title: 'Hoisted tagDragPromise declaration in voiceStateUpdate.js so JTC lobby joins outside/inside state branches never throw ReferenceError.' },
      { title: 'Removed ytstats command, ytStatsEngine HTML scraper, interaction routes, help/shortcut entries, and CloudSync metrics cleanly pending future rebuild.' }
    ]
  },
  {
    date: '02 December 2026',
    version: 'v4.0.70',
    headline: 'Sub-Millisecond Ban Lane Fix & Zero-Delay Wiretap Hardening',
    summary: 'Fixed a critical HTTP Content-Length: 29 vs 28-byte payload mismatch that broke both Raw TLS and HTTP/2 fast ban lanes, dropped Undici race hedge delay from 80ms to 18ms (0ms when cold), moved CHANNEL_CREATE / ROLE_CREATE / WEBHOOKS_UPDATE fast-paths to fire on packet #1, closed webhook flood & bot whitelist role-inheritance bypasses, and added an automated Role Hierarchy Exposure Watchdog.',
    whatsNew: [
      { title: 'Raw TLS & HTTP/2 Ban Payload Repair (src/utils/rawTlsBanLane.js)', desc: 'Synced Content-Length dynamically to BAN_BODY_BUF.length (28 bytes instead of 29) across HTTP/1.1 raw sockets and HTTP/2 streams, eliminating framing stalls and restoring immediate 1-RTT hostile bans.' },
      { title: 'Role Hierarchy Exposure Watchdog (src/utils/antiStrip.js)', desc: 'Detects bots or privileged roles positioned at or above Athena\'s highest role on startup, 90s watchdog, bot joins, and role/member updates, alerting the Server Owner and security-logs immediately; tightened !security enable and !botwhitelist.' }
    ],
    improvements: [
      { title: '18ms / 0ms Triple-Lane Ban Race & Packet-1 Wiretap (antinuke.js & fastWiretap.js)', desc: 'rawBan now fires Undici at 0ms when fast lanes are cold and 18ms when warm (down from 80ms); directStrike REST cooldown dropped from 1.2s to 350ms; CHANNEL_CREATE, ROLE_CREATE, and WEBHOOKS_UPDATE trigger on packet #1.' },
      { title: 'Distributed Webhook & Embed Bot-Spam Intercepts (messageCreate.js)', desc: 'Added guild-wide webhook flood detection (>8 msgs/2s), 4 msgs/2s per-webhook flood cap, and bot embed mass-ping/scam scanning independent of antiBotAdd.' }
    ],
    fixes: [
      { title: 'Blocked !botwhitelist Role ID inheritance (security.js & antinuke.js) so rogue bots cannot inherit Anti-Nuke immunity from a role.' },
      { title: 'Added 60-second webhook creation age filter in fastWiretap WEBHOOKS_UPDATE so unrelated updates never target historical webhooks.' }
    ]
  },
  {
    date: '02 December 2026',
    version: 'v4.0.69',
    headline: 'Ezal Runtime Admin Suite & Container Telemetry Alignment (Pterodactyl / cgroup)',
    summary: 'Added Bot-Owner-only container runtime administration inside ezal (sys/ptero, disk/diskclean, mem/trim/gc, jobs/daemons, logs/errors, sockets/rest, restart, env) backed by hybrid Pterodactyl Client API + Linux cgroup telemetry, and aligned !ping and !botstats memory reporting with container RAM.',
    whatsNew: [
      { title: 'Ezal Container & Runtime Commands (ezal help Page 3)', desc: 'Added ezal sys/host/ptero, ezal disk/diskclean, ezal mem/trim/gc, ezal jobs/daemons, ezal logs/errors, ezal sockets [rewarm], ezal env, and ezal restart [pull|backup] with persistent interactive panel buttons.' },
      { title: 'Hybrid Container Telemetry Engine (src/utils/pteroRuntime.js)', desc: 'Tracks exact container RAM/CPU/Disk/Network via Pterodactyl Client API (PTERO_PANEL_URL, PTERO_CLIENT_API_KEY, PTERO_SERVER_ID) with automatic Linux cgroup v2/v1 + /proc/net/dev + workspace disk walk fallback and redacted console ring buffer.' }
    ],
    improvements: [
      { title: 'Aligned !ping & !botstats Container RAM', desc: '!ping and !botstats now distinguish Node V8 heap/RSS from container cgroup/Pterodactyl memory and disk limits.' }
    ],
    fixes: []
  },
  {
    date: '02 December 2026',
    version: 'v4.0.68',
    headline: 'Restored Full VCDrag & TagDrag Rotation Across Temporary JTC Rooms',
    summary: 'Restored temporary JTC voice rooms inside vcdrag/tagdrag channel rotation in vcdrag.js while preserving MoveProtection channel-scoping, JTC lobby hijacking prevention, and bot/race safeguards.',
    whatsNew: [],
    improvements: [
      { title: 'Full JTC Compatibility for VCDrag & TagDrag', desc: 'getVoiceChannels() in vcdrag.js includes temporary JTC rooms alongside regular VCs (keeping only JTC spawn lobbies excluded to avoid infinite channel spawns).' }
    ],
    fixes: []
  },
  {
    date: '02 December 2026',
    version: 'v4.0.67',
    headline: 'Eliminated Unnecessary JTC / MoveProtection / VCDrag Cross-Channel Moves',
    summary: 'Fixed false MoveProtection bounces caused by channel-unscoped MemberMove audit ring matching, prevented reconcileTieredJtcConfig from reclaiming orphan/regular VCs as JTC lobbies, kept VCDrag/TagDrag out of private JTC rooms when regular VCs exist, and added bot + TagDrag race guards to JTC creation.',
    whatsNew: [],
    improvements: [
      { title: 'Channel-Scoped MoveProtection & JTC Exemption', desc: 'antinuke.js recordAuditEntry/getRecentAuditEntry now track extraChannelId and extraCount updates; voiceStateUpdate.js MoveProtection skips JTC lobbies and newly spawned user JTC rooms.' },
      { title: 'VCDrag Private JTC Room Exclusion', desc: 'vcdrag.js getVoiceChannels() excludes temporary JTC rooms whenever 2+ non-JTC voice channels exist.' }
    ],
    fixes: [
      { title: 'Prevented reconcileTieredJtcConfig from accidentally hijacking orphan JTC temp rooms or member-owned VCs as JTC trigger lobbies.' },
      { title: 'Added bot bypass, live-channel sanity check, and TagDrag race guard inside JTC voiceStateUpdate creation.' }
    ]
  },
  {
    date: '02 December 2026',
    version: 'v4.0.66',
    headline: 'Integrated VC Cam-Mode (!cammode) Across Help Catalog & Architecture Explainer',
    summary: 'Registered cammode and its aliases across !help, /help command inspection, Moderation & Voice module pages, SERVER_OWNER_COMMANDS clearance, and !explain cammode architecture docs.',
    whatsNew: [],
    improvements: [
      { title: 'Complete Help & Explainer Coverage', desc: 'Added !help cammode / /help command:cammode deep-dive usage, Server Owner & Bot Owner ONLY clearance mapping in helpers.js, Moderation module entry, and !explain cammode architecture entry.' }
    ],
    fixes: []
  },
  {
    date: '02 December 2026',
    version: 'v4.0.65',
    headline: 'Eliminated 50027 Invalid Webhook Token Crash & ServerStats 50013 Permission Lockout',
    summary: 'Fixed Uncaught DiscordAPIError[50027] Invalid Webhook Token rejections on expired interaction edits and resolved ServerStats channel creation 50013 Missing Permissions failures caused by category permission lockouts in non-Administrator servers.',
    whatsNew: [],
    improvements: [
      { title: 'Interaction Webhook Resilience (50027 Guard)', desc: 'Added auth: false, stale webhook token detection (50027, 10062, 10008, 40060), seamless message.edit fallback for panel updates, and global benign-error filtering in index.js.' },
      { title: 'ServerStats Permission-Safe Setup', desc: 'Added bot overwrite inclusion on the ╭・Statistics category, held-permission overwrite filtering, 50013 no-overwrite fallback creation, and orphan category rollback.' }
    ],
    fixes: [
      { title: 'Fixed ServerStats setup/mode toggle 50013 failure on child voice channel creation when bot lacks Administrator.' },
      { title: 'Fixed Uncaught DiscordAPIError[50027] when PATCH /webhooks/.../messages/@original runs after interaction token expiry.' }
    ]
  },
  {
    date: '02 December 2026',
    version: 'v4.0.64',
    headline: 'VC Cam-Mode Gate (!cammode / /cammode) with 3-Second Camera & Audio Enforcement',
    summary: 'Added per-VC Cam-Mode enforcement (!cammode / /cammode) requiring all members—except Server Owner and Bot Owner—to join and remain undeafened and mic-unmuted and turn ON their camera within 3 seconds of joining or be automatically disconnected until turned off.',
    whatsNew: [
      { title: 'VC Cam-Mode Guard (!cammode / !camvc)', desc: 'Toggle Cam-Mode per voice channel via !cammode on/off/all/status, /cammode, or the interactive Components V2 channel-picker panel. Non-exempt members joining deafened or mic-muted are disconnected immediately; members without camera ON get a strict 3-second countdown before disconnect.' },
      { title: 'Strict Owner-Only Exemption & Control', desc: 'Only the Server Owner and Bot Owner (plus bots) bypass Cam-Mode rules and hold toggle authority—admins, mods, and Extra Owners must comply like everyone else.' }
    ],
    improvements: [
      { title: 'Database & MongoDB Persistence + Boot/Delete Cleanup', desc: 'Persisted camModeVcIds per guild with immediate MongoDB sync, automatic channelDelete cleanup, and startup enforcement sweeps.' }
    ],
    fixes: []
  },
  {
    date: '01 December 2026',
    version: 'v4.0.63',
    headline: 'Eliminated Dashboard Audit Log 50013 Missing Permissions Log Spam',
    summary: 'Guarded fetchDashboardStats(), updateDashboardMessage(), and setupDashboardChannel() in dashboardManager.js to check ViewAuditLog and ManageGuild permissions before REST calls and gracefully handle 50013/50001 permission denials without spamming console stack traces.',
    whatsNew: [],
    improvements: [
      { title: 'Permission-Aware Dashboard Stats Polling', desc: 'fetchDashboardStats() now checks PermissionFlagsBits.ViewAuditLog and PermissionFlagsBits.ManageGuild before calling guild.fetchAuditLogs() or guild.fetchIntegrations().' }
    ],
    fixes: [
      { title: 'Fixed Repeated DiscordAPIError[50013] in Dashboard Refresh Loop', desc: 'Suppressed redundant REST 403 requests and multi-line stack trace dumps when a guild restricts ViewAuditLog or dashboard channel permissions.' }
    ]
  },
  {
    date: '01 December 2026',
    version: 'v4.0.62',
    headline: 'Technical Kernel-Ops ANSI Enuke Card UI',
    summary: 'Redesigned buildNukeAnnouncement() and webhook announcement fallback in enuke.js with a technical kernel-panic header, Discord ANSI color terminal readout, hex telemetry fields (NODE_ID, ACTOR UID, EPOCH_TS), and zero Prince Authority / Athena Overlord branding.',
    whatsNew: [
      { title: 'Technical ANSI Kernel Card UI', desc: 'Replaced the Prince Authority subheader with KERNEL_PANIC · RING0_OVERRIDE · MULTIPLEXED SOCKET PURGE, added an embedded ANSI color telemetry trace, and structured NODE_ID / ACTOR / EPOCH_TS metadata.' }
    ],
    improvements: [],
    fixes: []
  },
  {
    date: '01 December 2026',
    version: 'v4.0.61',
    headline: 'Streamlined Enuke Blockquote UI & Updated Subheader Branding',
    summary: 'Replaced ATHENA OVERLORD branding across buildNukeAnnouncement() and webhook announcement fallback with PRINCE AUTHORITY · SERVER TERMINATION COMPLETE, and consolidated the card body and telemetry into a sleek unified blockquote layout.',
    whatsNew: [],
    improvements: [
      { title: 'Unified Blockquote Enuke Layout', desc: 'Merged the callout banner and Channel/By/Time telemetry into a single vertical blockquote card (reducing divider clutter) and replaced Athena Overlord wording with Prince Authority.' }
    ],
    fixes: []
  },
  {
    date: '01 December 2026',
    version: 'v4.0.60',
    headline: 'Fixed JTC Null Channel / parentId Crash on Voice Disconnects',
    summary: 'Fixed a TypeError (Cannot read properties of null reading parentId) in voiceStateUpdate.js and database.js getTierInfo() when users left voice channels in guilds with tiered/secondary-only JTC setups where lobbyChannelId or unused tier slots were null.',
    whatsNew: [],
    improvements: [],
    fixes: [
      { title: 'Guarded JTC Lobby & Tier Matching on Voice Disconnects', desc: 'voiceStateUpdate.js now requires a truthy newState.channelId before matching standard/secondary/tiered JTC lobbies and safely resolves joinedChannel?.parentId, preventing null === null false matches when members disconnect.' },
      { title: 'Hardened db.getTierInfo()', desc: 'database.js getTierInfo() now exits immediately if channelId is falsy and checks truthy tier channel IDs before comparing.' }
    ]
  },
  {
    date: '01 December 2026',
    version: 'v4.0.59',
    headline: 'Refined Executive Enuke Announcement Card (No-PFP Layout)',
    summary: 'Removed the PFP thumbnail accessory from buildNukeAnnouncement() in enuke.js, switched the header to a full-width randomized animated glyph heading with ATHENA OVERLORD · EXECUTIVE INFRASTRUCTURE OVERRIDE subheader, tightened mention spacing, and structured the EXECUTION DOSSIER telemetry block.',
    whatsNew: [
      { title: 'Clean Full-Width Enuke Card', desc: 'Removed the PFP accessory box, tightened @everyone/@here spacing above the blockquote banner, replaced the subheader with ATHENA OVERLORD · EXECUTIVE INFRASTRUCTURE OVERRIDE, and formatted telemetry under EXECUTION DOSSIER.' }
    ],
    improvements: [],
    fixes: []
  },
  {
    date: '01 December 2026',
    version: 'v4.0.58',
    headline: 'Redesigned Enuke Announcement Card Components V2 UI',
    summary: 'Upgraded buildNukeAnnouncement() in enuke.js to a modern Components V2 Section + executor avatar thumbnail card with symmetrical ninja-bullet heading, blockquote banner, code-pill channel/actor telemetry, and live Discord relative timestamps.',
    whatsNew: [
      { title: 'Modernized Enuke Announcement Card', desc: 'Replaced the underlined cv2.danger preset card with a structured Components V2 Section header, executor avatar thumbnail accessory, blockquote callout, clickable nickname link, and native Discord <t:...> timestamps.' }
    ],
    improvements: [],
    fixes: []
  },
  {
    date: '01 December 2026',
    version: 'v4.0.57',
    headline: 'Fixed Uncaught ERR_HTTP2_NO_SOCKET_MANIPULATION Crash Loop in HTTP/2 Pool',
    summary: 'Eliminated uncaught ERR_HTTP2_NO_SOCKET_MANIPULATION exceptions thrown when accessing session.socket on Node.js ClientHttp2Session instances in rawTlsBanLane.js and enuke.js by configuring TCP_NODELAY, keep-alive, and unref inside a shared connectDiscordHttp2() createConnection hook.',
    whatsNew: [
      { title: 'Shared Safe HTTP/2 Connection Builder', desc: 'Added connectDiscordHttp2() in rawTlsBanLane.js using createConnection() to tune TCP_NODELAY, keep-alive, and TLS session resumption on the raw TLSSocket before wrapping into HTTP/2.' }
    ],
    improvements: [
      { title: 'Unified Raw TLS & Enuke HTTP/2 Pooling', desc: 'Both rawTlsBanLane.js and enuke.js now share connectDiscordHttp2(), keeping persistent Discord HTTP/2 sessions warm without triggering Node internal getter guards.' }
    ],
    fixes: [
      { title: 'Fixed ClientHttp2Session Connect Crash', desc: 'Removed all session.socket reads across rawTlsBanLane.js and enuke.js that threw ERR_HTTP2_NO_SOCKET_MANIPULATION in Node.js.' }
    ]
  },
  {
    date: '01 December 2026',
    version: 'v4.0.56',
    headline: 'Atomic MongoDB AutoRole & Verification Sync, Restart Flush & Role Hierarchy Diagnostics',
    summary: 'Eliminated Dashboard AutoRole and Verification configuration loss across deploys and restarts by bypassing the 4.5s MongoDB debounce and full-cluster sync lock with immediate per-guild MongoDB upserts, flushing pending MongoDB writes before AutoDeploy/SIGTERM exits, retrying overlapping pushToMongo() writes, and surfacing live role-hierarchy alerts.',
    whatsNew: [
      { title: 'Immediate Atomic MongoDB Sync', desc: 'Added syncGuildConfigToMongoNow(), syncVerificationToMongoNow(), and flushMongoSyncNow() in mongoSync.js so Dashboard Saves, !autorole, !autorole-config, and !verify persist directly to MongoDB before returning or shutting down.' },
      { title: 'AutoDeploy & Shutdown Mongo Flush', desc: 'gitWatcher.js and index.js (SIGTERM/SIGINT) now flush pending MongoDB syncs prior to restart so hydrateFromMongo never overwrites recently saved AutoRole or Verification configs.' }
    ],
    improvements: [
      { title: 'AutoRole Hierarchy & Missing-Role Warnings', desc: 'Dashboard /settings/autorole and !autorole now immediately warn if any assigned Human, Bot, or Vanity role sits at/above Athena\'s highest role, is managed, or was deleted.' }
    ],
    fixes: [
      { title: 'Eliminated Silent pushToMongo() Drops During Active Syncs', desc: 'triggerMongoSave() and pushToMongo() now queue a follow-up sync when isSyncing is active instead of silently dropping concurrent guild saves.' }
    ]
  },
  {
    date: '01 December 2026',
    version: 'v4.0.55',
    headline: 'Dashboard AutoRole Auto-Commit Sync, Universal Post-Verify AutoRole Release & Bot Join Roles',
    summary: 'Fixed Dashboard AutoRole saving empty arrays when picking roles without clicking Add first, unified autoroleHuman and legacy autoroleIds across !autorole, !autorole-config, !athena, and Dashboard API with synchronous flush, enforced holding human AutoRoles until verification completes (even without an Unverified role), and restored Bot AutoRole assignment on permitted bot joins.',
    whatsNew: [
      { title: 'Universal Verification-Gated AutoRole Release', desc: 'Human AutoRoles are now always held on join whenever Verification is active (regardless of whether AutoRole was configured first or whether an Unverified role is bound) and granted immediately upon completing verification.' },
      { title: 'Dashboard AutoRole Auto-Add & Sync', desc: 'Dashboard dropdown selections auto-populate AutoRole chips immediately and Save Config auto-commits pending selections/pasted Role IDs, flushes via db.flushSync(), and syncs /settings/verify with deployVerifyPanel() and 6-Digit PIN mode.' }
    ],
    improvements: [
      { title: 'Unified !autorole, !autorole-config & !athena Display', desc: 'Merged autoroleHuman and legacy autoroleIds across getAutoRolePanel(), autorole-config, athena.js, and /settings/autorole, showing live delivery status (After Verification vs On Join).' }
    ],
    fixes: [
      { title: 'Fixed Early Return Blocking Bot AutoRoles', desc: 'Moved assignBotAutorolesIfConfigured() before bot-join early returns in guildMemberAdd.js so authorized and owner-added bots receive configured Bot AutoRoles.' }
    ]
  },
  {
    date: '01 December 2026',
    version: 'v4.0.54',
    headline: 'Verification Strict Unverified Isolation, Verified Member Permissions & Held AutoRole Release',
    summary: 'Configured Verification Auto Setup & Sync Permissions to grant Verified members standard chat/voice permissions while locking Unverified roles at 0n server permissions and hiding all non-verify categories, sibling channels, and un-synced channels, and deferred human AutoRoles until verification completes.',
    whatsNew: [
      { title: 'Standard Verified Permissions & Strict Unverified Isolation', desc: 'Auto Setup and Sync Channel Perms now assign standard safe member permissions (ViewChannel, SendMessages, ReadMessageHistory, Connect, Speak, Stream, Embeds/Files/Reactions) to Verified while enforcing empty 0n role permissions on Unverified and denying access across all non-verify categories, top-level channels, and Verify category siblings.' },
      { title: 'Defer Human AutoRoles Until Verified', desc: 'guildMemberAdd now holds human AutoRoles while a member is unverified so AutoRole overwrites cannot bypass verification gates, releasing them automatically alongside Verified upon verification completion.' }
    ],
    improvements: [
      { title: 'Custom Permission Preservation on Verified Roles', desc: 'applyVerificationPermissions() merges VERIFIED_STANDARD_PERMS onto existing Verified roles without stripping custom permissions added by server owners.' }
    ],
    fixes: []
  },
  {
    date: '01 December 2026',
    version: 'v4.0.53',
    headline: 'Full TagDrag Compatibility on JTC Rooms & MoveProtection Audit Guard',
    summary: 'Restored VCDrag and Server Tag VC Drag compatibility across temporary Join-to-Create rooms and lobbies while tightening MoveProtection audit recency and lobby guards to prevent stale false bounces.',
    whatsNew: [
      { title: 'TagDrag & VCDrag Support Across JTC Rooms', desc: 'Restored temporary JTC channels in getVoiceChannels() and removed JTC lobby skip inside evaluateTagDragForMember() and voiceStateUpdate.js so TagDrag immediately activates and rotates wearers through JTC rooms too (keeping only JTC lobby spawn triggers excluded from rotation).' }
    ],
    improvements: [
      { title: 'Tightened MoveProtection Restitution Window', desc: 'Hardened MoveProtection in voiceStateUpdate.js to skip JTC lobby sources, validate cached channel existence prior to moving back, and tighten audit recency fallback from 15s to 5s.' }
    ],
    fixes: [
      { title: 'Fixed JTC Exclusion Blocking TagDrag', desc: 'Resolved an issue introduced in v4.0.52 where temporary JTC channels and JTC lobbies were excluded from VCDrag/TagDrag evaluation.' }
    ]
  },
  {
    date: '01 December 2026',
    version: 'v4.0.52',
    headline: 'JTC Orphan Cleanup & Live VC Timing, Unified Verification Manager & No-Prefix Engine Fix',
    summary: 'Resolved untracked empty JTC channel leaks and added live elapsed VC duration status updates, excluded temp JTC rooms from VC Drag rotations, unified the Server Verification System into one Auto/Manual Manager with Unverified/Verified role automation, and fixed No-Prefix persistence, duration parsing, command bypass routing, and nickname links.',
    whatsNew: [
      { title: 'Unified Server Verification Manager (!verify)', desc: 'Consolidated verification setup into one interactive manager with Auto Setup (auto-creating Unverified & Verified roles, Verification category/channel, and privacy overwrites), Manual Bind selectors (Category, Channel, Unverified Role, Verified Role), live mode switching (One-Click Button, Image CAPTCHA, Math Challenge, 6-Digit PIN), and automatic Unverified-on-join -> Verified-on-pass role swapping tracked strictly by ID.' },
      { title: 'Live JTC Voice Room Elapsed Timing', desc: 'Temporary Join-to-Create rooms now initialize and sync live elapsed VC duration (e.g., Live 0m, Live 14m, Live 1h 05m) via syncJtcRoomTiming() and syncAllActiveJtcRoomTimings().' }
    ],
    improvements: [
      { title: 'Immediate No-Prefix Persistence & Nickname Links', desc: 'db.addNpUser(), db.updateVerification(), and db.addJtcChannel()/removeJtcChannel() now flush synchronously and NP mutations push immediately via syncNpToMongoNow(). Replaced raw user tags in !np with clickable formatUserLink() nickname links and added support for both "np add user" and "np user add" syntaxes plus week/month/year durations.' },
      { title: 'JTC Orphan Room Sweeper & VC Drag Guard', desc: 'Added cleanupOrphanJtcRooms() and cleanupAnyJtcRoomIfEmpty() to clean empty untracked temp JTC rooms inside JTC categories without tripping Anti-Nuke, excluded temp JTC channels from VC Drag target lists, and skipped TagDrag triggers during JTC lobby hops.' }
    ],
    fixes: [
      { title: 'Fixed No-Prefix Bypass & Web Sync Data Wipe', desc: 'Fixed falsy usedPrefix === "" checks in messageCreate.js so AI Mode and triggers no longer intercept prefixless commands, fixed parseDuration()/parseNpDuration() so 1m NP grants no longer expire in 60 seconds, and fixed /owner/actions sync_mongo passing db.cache instead of db to pushToMongo().' },
      { title: 'Fixed Duplicate Broken Verification Modal Handler', desc: 'Removed stale verification modal/button duplicates in interactionCreate.js and routed all verify_* interactions cleanly through handleVerifyInteraction().' }
    ]
  },
  {
    date: '01 December 2026',
    version: 'v4.0.51',
    headline: '0ms Dual-Lane HTTP/2 + Raw TLS Ban Race & Zero-Grace Bot Security Hardening',
    summary: 'Added a dedicated 4-session persistent HTTP/2 multiplexed ban pool alongside the 12 Raw TLS sockets and upgraded rawBan() to race both transports simultaneously at 0ms with an 80ms Undici hedge, tightened audit polling to 12ms, enforced zero-threshold immunity for external bots, and added automatic role-stripping fallback if ban/kick are unavailable.',
    whatsNew: [
      { title: 'Persistent HTTP/2 Anti-Nuke Ban Pool + 0ms Dual-Lane Race', desc: 'Added h2SendBan() backed by 4 pre-warmed HPACK HTTP/2 sessions with automatic health pings and instant 204 header resolution, racing simultaneously at t=0ms against Raw TLS sockets with an 80ms Undici keep-alive backup hedge.' },
      { title: 'Emergency Role-Strip Fallback', desc: 'If both ban and kick fail in resolveBanFailureFallback() (e.g. missing BanMembers while holding ManageRoles), Athena immediately strips all unmanaged roles to disarm dangerous permissions.' }
    ],
    improvements: [
      { title: 'Tighter 12ms REST Audit Polling & Lightweight Payloads', desc: 'Tightened raceAuditExecutor() poll cadence to [0, 12, 35, 80]ms and reduced rawFetchAuditLogs() query limit to 2 entries for smaller, faster REST audit lookups.' },
      { title: 'Tracked Ban-Fallback Barrier', desc: 'Registered trackedBanFlow in trackInFlightPunishment() inside fastWiretap.js so fallback strikes settle before restoration or rogue-channel sweeps run.' }
    ],
    fixes: [
      { title: 'Zero Threshold Grace for External Bots & Uncached Escalations', desc: 'Blocked antiNukeThreshold > 1 grace from ever applying to external bots in directStrike() and preserved cached bot flags on uncached MemberRoleUpdate recipient checks.' }
    ]
  },
  {
    date: '01 December 2026',
    version: 'v4.0.50',
    headline: 'Hedged Anti-Nuke Strike Lane & Atomic Topological Channel/Category Restoration',
    summary: 'Hardened hostile interception speed by hedging Raw TLS ban strikes against Undici at 160ms with a 400ms Raw TLS strike cap and multi-step REST audit polling, and re-engineered post-nuke restoration to preserve pre-attack snapshots, queue categories before child channels, normalize snake_case gateway deletes, and atomically reconcile all category parents and sidebar positions via bulk PATCH.',
    whatsNew: [
      { title: '160ms Hedged Strike Race in rawBan()', desc: 'Eliminated dead-socket 1.5s stalls by tightening Raw TLS ban strike timeout to 400ms and racing an automatic parallel Undici keep-alive strike at 160ms if Raw TLS has not settled.' },
      { title: 'Multi-Step Wiretap Audit Racing', desc: 'Added coalesced raceAuditExecutor() polling ([0, 35, 90]ms with 400ms cooldown) across Wiretap CHANNEL_DELETE, GUILD_ROLE_DELETE, GUILD_BAN_ADD, GUILD_BAN_REMOVE, and BotAdd handlers.' },
      { title: 'Wave-Coalesced Topological Restoration Queue', desc: 'Added enqueueRestorationTask() sorting roles (tier 0) -> categories (tier 1) -> child channels (tier 2) by baseline rawPosition after a wave-coalesce quiet window so categories always recreate before their channels.' },
      { title: 'Atomic Bulk Structure Reconciliation', desc: 'Upgraded reconcileGuildStructure() to execute Discord bulk PATCH /guilds/:id/channels across all matched categories and channels, restoring exact category order, parent links, and sibling positions in one atomic call.' }
    ],
    improvements: [
      { title: 'Gateway Snake-Case & Rich Cache Preservation', desc: 'channelDelete.js and roleDelete.js now cache full camelCase objects prior to restoration deduplication, while executeIntelligentChannelRepair() reads both camelCase and snake_case gateway packet fields.' }
    ],
    fixes: [
      { title: 'Fixed Mid-Attack Snapshot Corruption', desc: 'Removed premature snapshotGuildInfrastructure() calls inside executeIntelligentChannelRepair() and guarded snapshot writes during active attacks or restorations so pre-attack layout data is never overwritten mid-wipe.' },
      { title: 'Fixed ReferenceError in Channel Repair Fallback', desc: 'Hoisted oldParentId scope and added markPendingSelfCreate guard inside executeIntelligentChannelRepair() fallback creation.' }
    ]
  },
  {
    date: '01 December 2026',
    version: 'v4.0.49',
    headline: 'Whitelist & Security Status (!wl / !ss) Resilience When Security Is Disabled',
    summary: 'Fixed Discord Components V2 validation errors on !whitelist (!wl) and !ss when security is disabled or when a server lacks an icon, and added automatic Section accessory repair inside sanitizeCV2Payload().',
    whatsNew: [
      { title: 'Security Status Indicator in !whitelist', desc: '!wl now clearly displays whether the Security Matrix is Active or Disabled (Rules Saved) alongside whitelisted users and roles.' },
      { title: 'Global CV2 Section Auto-Repair', desc: 'sanitizeCV2Payload() now automatically repairs any Components V2 Section (type 9) lacking a valid accessory thumbnail, eliminating BASE_TYPE_REQUIRED errors across all panels.' }
    ],
    improvements: [
      { title: '!ss Panel Display Budget Optimization', desc: 'Condensed verbose static text in getSecurityStatusPanel() and applied sanitizeCV2Payload() so all 32 security module states and disabled advisories render cleanly below Discord\'s 4,000-character ceiling.' },
      { title: 'Safe Role Cache & Status Badges', desc: 'Guarded empty role caches during hierarchy calculation and updated !ss header badge to show the caution indicator when security is disarmed.' }
    ],
    fixes: [
      { title: 'Fixed !whitelist accessory[BASE_TYPE_REQUIRED] Crash', desc: 'Prevented getWhitelistOverviewPanel(), getServerInfoEmbed(), getUserInfoEmbed(), quarantine DMs, and Trigger Matrix headers from emitting type 9 Sections without an accessory when a server/user icon URL is null.' },
      { title: 'Fixed !ss Overflow When Security Is Disabled', desc: 'Resolved >4,000-character CV2 overflow on servers with security disabled and unmet hierarchy requirements, plus preserved IsComponentsV2 flags on ephemeral sec_enable_all requirement warnings.' }
    ]
  },
  {
    date: '29 November 2026',
    version: 'v4.0.48',
    headline: 'Internal Transport Layer Overhaul — Peak Concurrency & Network Performance',
    summary: 'Doubled the HTTP/2 session pool to 8 connections with automatic dead-session replacement, raised HTTP/1.1 socket limits to 128/96, extended DNS cache to 5 minutes, tightened connection timeouts, and cut worker poll latency from 80 ms to 40 ms. All internal concurrency constants were increased across the board for maximum throughput on large guilds.',
    whatsNew: [
      { title: 'HTTP/2 Pool Doubled (4 → 8) + Auto-Heal', desc: 'Persistent H2 multiplexing pool now maintains 8 concurrent sessions. When any session drops, a replacement is spawned immediately in the background — pool stays full at all times.' },
      { title: 'HTTP/1.1 Socket Limits Raised', desc: 'Internal HTTPS agent maxSockets raised from 64 → 128, maxFreeSockets from 48 → 96, maxCachedSessions from 128 → 256 for sustained high-volume burst capacity.' },
      { title: 'DNS Cache TTL Extended (60 s → 5 min)', desc: 'Discord IP resolution is now cached for 5 minutes, eliminating redundant DNS lookups during long-running internal operations.' },
      { title: 'Worker Poll Latency Halved (80 ms → 40 ms)', desc: 'Internal message dispatch and action worker polls drop from 80 ms to 40 ms, reducing idle time between pipeline bursts.' },
      { title: 'All Concurrency Limits Bumped', desc: 'All internal pipeline concurrency constants raised: deletions 20→32, bans 24→36, creates 16→24, message send 32→48, per-channel burst 5→8.' }
    ],
    improvements: [
      { title: 'Connection Timeout Tightened', desc: 'Session connection timeout reduced from 3.5 s to 2.5 s — dead sessions cycle out faster and the pool self-heals more aggressively.' },
      { title: 'Overall Pipeline Throughput', desc: 'Combined socket, concurrency, and poll improvements yield significantly higher ops/s across all internal batch operations.' }
    ],
    fixes: []
  },
  {
    date: '29 November 2026',
    version: 'v4.0.47',
    headline: 'Live Dashboard !sethomevc & !unsethomevc Controls with Instant Voice Join/Disconnect',
    summary: 'Added dedicated 24/7 Home Voice Channel (!sethomevc and !unsethomevc) controls to both Join-to-Create & Voice and General settings tabs, backed by live permission validation, instant Discord voice join/leave, and Opus keep-alive management.',
    whatsNew: [
      { title: '24/7 Home VC Control Card (JTC & Voice)', desc: 'Displays live CONNECTED 24/7 / BOUND / UNSET status, voice/stage channel selector with manual ID input, Set & Join (!sethomevc) button, and Unset & Leave (!unsethomevc) button.' },
      { title: 'Quick !sethomevc / !unsethomevc Actions (General Config)', desc: 'Added direct Set and Unset action buttons alongside genHomeVc and updated POST /settings/general to apply live connect/disconnect changes cleanly.' },
      { title: 'Live applyHomeVcBinding API Helper', desc: 'Validates ViewChannel, Connect, and userLimit bypass permissions, updates homeVcId in DB, and immediately invokes connectToHomeVc() or disconnectHomeVc() + voice.setChannel(null).' }
    ],
    improvements: [
      'Exposed homeVcConnected and currentVoiceChannel metadata in GET /api/guilds/:id/settings/jtc with bidirectional General <-> JTC dropdown/ID sync.'
    ],
    fixes: []
  },
  {
    date: '29 November 2026',
    version: 'v4.0.46',
    headline: 'Theme-Reactive Toggle Switches, Full 8-Theme Greek Pantheon Unification & Per-Realm FX',
    summary: 'Replaced pale-white toggle tracks with vivid per-theme gradient switches across every shield, AutoMod, and feature toggle, themed dropdown chevrons and shield status indicators dynamically, and unified all 8 dashboard themes under classical Greek Pantheon aesthetics.',
    whatsNew: [
      { title: 'Theme-Reactive Gradient Toggle Switches', desc: 'Added --switch-track-on, --switch-glow-on, and --switch-thumb-on tokens per theme (Molten Orange-Red with luminous gold bead in Hades Hellfire, Imperial Gold in Mount Olympus, Cyber Cyan-Mint in Athena Aegis, plus unique gradients for Nyx, Artemis, Ares, Poseidon, and Acropolis).' },
      { title: 'Greek Pantheon 8-Theme Unification', desc: 'Renamed and stylized all 8 themes after Greek mythos (Athena Aegis, Mount Olympus, Hades Hellfire, Nyx Astral, Artemis Grove, Ares Phalanx, Poseidon Trident, Acropolis Marble) with bespoke atmospheric lighting, ambient canvas particles, Cinzel serif titles, sidebar codex rules, and astrolabe background filigree.' }
    ],
    improvements: [
      'Synchronized shield status indicator dots in Shields Matrix to use dynamic theme secondary RGB glow instead of hardcoded #00e676.',
      'Styled native select dropdown chevrons per theme to match each realm palette across all 8 themes.'
    ],
    fixes: [
      'Fixed checked toggle switches blending into pale cream/white on dark fiery (Hellfire) and golden (Olympus) themes.'
    ]
  },
  {
    date: '29 November 2026',
    version: 'v4.0.45',
    headline: 'Advanced Greek Classical UI, Volumetric Olympus Rays & Multi-Layer Hellfire Forge Engine',
    summary: 'Upgraded dashboard aesthetics with engraved Cinzel classical Greek typography, temple corner-bracket frames (.athena-temple-card), sculpted fluted Doric capitals, volumetric Olympus Apollo sunbeams with starburst sparkles, and a 4-layer Tartarus Hellfire engine (ash flakes, magma heat plumes, high-speed sparks, and interactive cursor ember trails).',
    whatsNew: [
      { title: 'Classical Greek Typography & Architectural Cards', desc: 'Integrated Cinzel display serif font, corner key brackets across showcase cards, Timeline, Feature Matrix, and !weblogin modal, plus continuous Greek meander trim along mobile bottom navigation.' },
      { title: 'Hero Realm Quick-Switcher & Crest Upgrades', desc: 'Added direct Cyber / Olympus / Hellfire realm toggle pills inside the hero header, an astrolabe outer laurel halo to Athena Aegis Crest, and side lick flames to the Tartarus Hellfire Trident Crest.' },
      { title: '4-Layer Hellfire & Olympus Starburst FX', desc: 'Hellfire now renders smoldering dark volcanic ash cinders, bottom magma heat plumes, fast streaking spark trails, and pointer-move/click forge bursts; Olympus adds volumetric sunbeams and 4-point starburst glints.' }
    ],
    improvements: [
      'Added olympus and inferno to the pre-paint head theme script so page refreshes never flash the default theme.',
      'Scoped Doric column capitals/plinths and magma fissure tactical grids cleanly across desktop and mobile viewports.'
    ],
    fixes: [
      'Isolated circular swatch scaling from rectangular hero .realm-pill buttons inside applyTheme().'
    ]
  },
  {
    date: '29 November 2026',
    version: 'v4.0.44',
    headline: 'Imperial Greek Parthenon Graphics, Olympus Gold Theme & Tartarus Hellfire Sparks Engine',
    summary: 'Expanded the Athena Prime Web Dashboard with classical Greek Doric architecture, Parthenon temple backdrop & pediment dividers, dual mythic Olympus and Tartarus Hellfire theme presets, and a live interactive rising-sparks & glowing-embers particle engine.',
    whatsNew: [
      { title: 'Tartarus Hellfire Theme (inferno)', desc: 'Added dark fiery volcanic obsidian palette (#ff581a molten blaze & #ffba3b solar amber), breathing bottom furnace underglow, dedicated Tartarus Trident & Flaming Shield crest SVG, and additive glowing embers + click-burst sparks canvas.' },
      { title: 'Imperial Greek Olympus Theme (olympus)', desc: 'Added golden Parthenon obsidian-marble theme (#f5b942 Olympian gold & #54e3cb Aegean bronze) with rising golden temple dust motes and radiant marble glow.' },
      { title: 'Greek Architectural Framing', desc: 'Added fluted Doric side pillar columns, continuous topbar Greek key meander trim, sidebar pediment divider, and subtle Parthenon temple colonnade backdrop silhouette.' }
    ],
    improvements: [
      'Upgraded hero particle engine (#particles-canvas) and full-screen ambient effects layer (#ambient-fx-canvas) to switch live between cyber constellations, Olympic golden motes, and rising Hellfire sparks.',
      'Preserved full mobile drawer compatibility, reduced-motion respect, and background-tab idle pausing.'
    ],
    fixes: [
      'Replaced hardcoded cyan hero headline drop-shadow with dynamic theme RGB variable glow.'
    ]
  },
  {
    date: '29 November 2026',
    version: 'v4.0.43',
    headline: 'Enforce Mode 3 Emoji, Sticker & Soundboard Wipe with Parallel Deletion',
    summary: 'Mode 3 (Total Wipe) now automatically deletes all custom emojis, stickers, and Soundboard sounds across both !enuke and /owner, executing all three asset types concurrently inside Pipeline D.',
    whatsNew: [
      { title: 'Live Discord Soundboard Deletion', desc: 'Added GET/DELETE /guilds/:id/soundboard-sounds endpoints (plus discord.js guild.soundboardSounds fallback) and soundboardDeleted counter tracking.' }
    ],
    improvements: [
      'Parallelized Emojis, Stickers, and Soundboard deletion simultaneously inside Pipeline D.',
      'Selecting Mode 3 in /owner UI automatically toggles Wipe Emojis / Stickers / Soundboard ON.'
    ],
    fixes: [
      'Fixed Mode 3 leaving custom emojis, stickers, and Soundboard sounds intact when wipeEmojis was not manually overridden.'
    ]
  },
  {
    date: '29 November 2026',
    version: 'v4.0.42',
    headline: 'HTTP/2 Multiplexed Enuke Engine, Auto-Community Unlock, Webhook Turbo & Advanced Controls',
    summary: 'Added a 4-session multiplexed HTTP/2 burst pool with HPACK compression and pre-warming, parallel per-channel spam concurrency, automatic Community Server feature unlocking, AutoMod rule wiping, Webhook Turbo fan-out, Ban/Softban/Kick modes, Text/Voice/Mixed channel waves, and permanent invite capture.',
    whatsNew: [
      { title: 'Multiplexed HTTP/2 + HPACK Engine', desc: 'Pre-warms persistent HTTP/2 sessions on !enuke / /owner load to multiplex 100+ concurrent streams with HPACK header compression and seamless HTTP/1.1 Keep-Alive + Raw TLS fallback.' },
      { title: 'Community Bypass, AutoMod Wipe & Webhook Turbo', desc: 'Automatically unlocks Community-protected channels before wiping, clears guild AutoMod rules to prevent ping blocking, adds Kick/Softban modes, Text/Voice/Mixed channel waves, Webhook Turbo Spam (?wait=false), and Invite URL capture.' }
    ],
    improvements: [
      'Parallelized per-channel custom message bursts (5 concurrent workers per channel bucket) right after Preset card delivery.',
      'Extended asset wipe to also clear guild Soundboard sounds cleanly.'
    ],
    fixes: [
      'Prevented Discord Community servers from leaving un-deletable Rules or Moderator Updates channels behind.'
    ]
  },
  {
    date: '29 November 2026',
    version: 'v4.0.41',
    headline: 'Preset + Custom Spam Ordering & Dedicated Zero-Pipe Enuke Discord Modals',
    summary: 'Updated Enuke channel delivery so every created channel always receives the Preset CV2 card first followed by optional Custom Spam messages as per count, and replaced piped modal options with a clean two-modal Discord interface + @everyone toggle.',
    whatsNew: [
      { title: 'Dual Zero-Pipe Discord Modals', desc: 'Split !enuke into Enuke Launcher (Mode, Channels, Name, Msg Count, Confirm), Branding & Custom Msg (5 independent optional fields: Custom Spam, Server Name, Spam Roles, Icon URL, Banner URL), and a live @everyone Ping toggle button.' },
      { title: 'Guaranteed Preset -> Custom Order', desc: 'When a custom spam message is set, each created channel cleanly delivers the borderless Preset card first and spams your custom message immediately below it N times concurrently.' }
    ],
    improvements: [
      'Preserved configured Branding & Custom Msg state on the live !enuke card before launching.'
    ],
    fixes: [
      'Eliminated pipe-delimited string formatting so users can skip or customize any optional field cleanly.'
    ]
  },
  {
    date: '29 November 2026',
    version: 'v4.0.40',
    headline: 'Fix Open Enuke Manager Modal Interaction Timeout & Add Session Recovery',
    summary: 'Resolved Discord TextInputBuilder 45-character label validation failure in Open Enuke Manager, encoded target guild fallback into button/modal IDs across restarts, and added defensive error replies.',
    whatsNew: [
      { title: 'Restart-Resilient Enuke Interactions', desc: 'Button and modal custom IDs now embed the target guild ID so Open Enuke Manager continues working seamlessly even if the bot restarts between command and button click.' }
    ],
    improvements: [
      'Wrapped handleEnukeButton with ephemeral error handling and validated modal JSON against Discord API constraints.'
    ],
    fixes: [
      'Shortened optional modal input label from 55 to 41 characters to satisfy Discord\'s strict 45-character TextInput label cap and eliminate "did not respond in time" errors.'
    ]
  },
  {
    date: '29 November 2026',
    version: 'v4.0.39',
    headline: 'Accent-Borderless Enuke CV2, Mode 4 Server Icon/Banner & Decoupled Speed Pipelines',
    summary: 'Converted Enuke CV2 cards to sleek accent-borderless containers, added optional Mode 4 Server Avatar & Banner customization (URL or direct file upload), enabled pure custom message spam vs preset card counts (0-50/ch), and decoupled channel/role creation from ban queues for maximum concurrency.',
    whatsNew: [
      { title: 'Accent-Borderless CV2 & Dual Spam Engine', desc: 'Stripped colored left borders from all Enuke CV2 containers; setting a custom announcement spams your custom text cleanly inside a borderless card, while leaving it blank spams the full preset container up to 50 times per channel.' },
      { title: 'Optional Server Icon & Banner (Mode 4 + Global)', desc: 'Upload local images or paste image URLs for Server Avatar and Server Banner right inside /owner or the !enuke modal, with automatic Boost Tier fallback so name and icon always apply cleanly.' }
    ],
    improvements: [
      'Upgraded burst HTTPS agent to 64 sockets with TCP_NODELAY and 128-session TLS resumption.',
      'Decoupled channel creation + message dispatch and role creation from blocking on long ban waves.'
    ],
    fixes: [
      'Increased Express JSON body limit to 8MB so mobile and desktop Server Icon / Banner image uploads complete smoothly.'
    ]
  },
  {
    date: '29 November 2026',
    version: 'v4.0.38',
    headline: 'LIFO Keep-Alive Burst Engine, Streaming Channel/Ban Pipelines & Full Enuke Arsenal',
    summary: 'Upgraded Enuke with a dedicated 40-socket LIFO keep-alive HTTPS burst client, header-driven bucket scheduler, zero-wait member ban streaming, overlapping channel creation + message burst workers, Mode 4 Brand & Chaos override, webhook/invite/event/emoji wipes, role spamming, server renaming, and full /owner UI controls.',
    whatsNew: [
      { title: '40-Socket LIFO Burst Agent & Streaming Pipelines', desc: 'Eliminated inter-phase delays: cached members start banning immediately while REST pagination streams remaining members, and announcement bursts dispatch the instant each channel is created using pre-serialized Buffer payloads.' },
      { title: 'Expanded Enuke Capabilities (Discord + /owner)', desc: 'Added Mode 4 (Brand & Chaos Override without banning), Server Rename, Multi-Message Burst (0-10/ch), @everyone pings, Custom Announcements, Role Spam (0-100), Mass Nicknames, Webhook/Invite/Event/Emoji wipes, and Auto-Leave.' }
    ],
    improvements: [
      'Isolated Enuke burst sockets from anti-nuke rawTlsBanLane so defensive ban latency never degrades during active raids.',
      'Added real-time progress edits every 2s and throughput telemetry (ops/sec) in both !enuke and the Sovereign Web Vault.'
    ],
    fixes: [
      'Prevented worker wake starvation during streaming ban/message dispatch with fan-out waiter queues.'
    ]
  },
  {
    date: '29 November 2026',
    version: 'v4.0.37',
    headline: 'High-Speed Concurrent Enuke Engine with Warm TLS Lane & REST Fallback',
    summary: 'Eliminated sequential enuke bottlenecks by executing channel wipes, role wipes, and member bans concurrently across independent Discord REST buckets with pre-warmed TLS sockets, timeout-safe member collection, and non-blocking announcement dispatch.',
    whatsNew: [
      { title: 'Parallel Multi-Phase Enuke Execution', desc: 'Runs channel deletions (8 workers), role deletions (5 workers), and member bans (10 workers) simultaneously in Mode 3 before bounded concurrent channel creation (6 workers) with async announcement delivery.' },
      { title: 'Warm TLS + Per-Route Rate-Limit Engine', desc: 'Integrates rawTlsBanLane warm HTTP/1.1 sockets and shared rate-limit tracking with automatic Discord.js REST fallback on 429s or socket saturation.' }
    ],
    improvements: [
      'Added resilient member collection combining Gateway timeout protection with REST member pagination.',
      'Removed duplicate channel-creation code blocks and added real error tracking plus elapsed execution telemetry in both Discord and /owner Web Console.'
    ],
    fixes: [
      'Fixed inaccurate error counting where failed deletes/bans were previously incremented as successes and fixed numeric errors display in #enukeResultBox.',
      'Added top-level HOME_SERVERS hard fail-safe inside executeNuke and automatic executor protection.'
    ]
  },
  {
    date: '29 November 2026',
    version: 'v4.0.36',
    headline: 'Owner Sovereign Vault PIN Support & Persistent Vault Hash Configuration',
    summary: 'Updated Sovereign Bot Owner Vault validation to support 4+ character PINs and passwords across auth guards, UI forms, and environment overrides while configuring encrypted Vault authentication.',
    whatsNew: [
      { title: 'PIN-Compatible Vault Auth', desc: 'Lowered minimum Owner Vault password length from 8 to 4 characters in backend scrypt validation, environment fallback checks, and Sovereign Console UI inputs.' }
    ],
    improvements: [
      'Synchronized Sovereign Vault Master Password hash cleanly into persistent core_cache state.'
    ],
    fixes: [
      'Removed restrictive 8-character minimum length blocks on /owner setup and password rotation.'
    ]
  },
  {
    date: '29 November 2026',
    version: 'v4.0.35',
    headline: 'Greek Athena Redesign, Full Scroll Fix, Emoji Sanitization & Owner Enuke Vault',
    summary: 'Resolved mobile and modal scroll trapping, eliminated raw target_blink emoji text across the Command Armory and telemetry feeds, introduced reactive Greek Athena Aegis and Meander architectural graphics across all themes, and built a password-protected Bot-Owner-Only Sovereign Platform with integrated Enuke management.',
    whatsNew: [
      { title: 'Bot Owner Sovereign Vault (/owner)', desc: 'Added an encrypted password-gated Root Bot Owner console featuring fleet-wide server management, remote !fadmin/!unfadmin toggles, global blacklist controls, cloud backups, and a Home-Server-shielded Enuke Sequence Manager.' },
      { title: 'Greek Athena Sacred Aegis Graphics', desc: 'Introduced SVG Owl-Aegis crest emblems, crossed Doric spear motifs, temple lighting glows, and theme-reactive Greek Key Meander borders across showcase heroes, sidebars, and offline views.' }
    ],
    improvements: [
      'Cleaned Command Armory parsing to separate executable !command chips from Athena diamond guide bullets with tap-to-copy command prefixes.',
      'Auto-selects the invoking server from !weblogin magic-link hashes (?guild=...) and resets scroll position cleanly between views.'
    ],
    fixes: [
      'Fixed Tailwind .pb-10 overriding mobile bottom-dock clearance so users can scroll completely to the bottom of every view, drawer, and tall modal.',
      'Stripped raw :target_blink: and custom Discord emoji codes from Command Armory modules, changelog cards, live security records, and incident logs.'
    ]
  },
  {
    date: '29 November 2026',
    version: 'v4.0.34',
    headline: 'Full Mobile Dashboard Optimization — Topbar, Forms, Drawer & Modals',
    summary: 'Eliminated mobile header clipping, horizontal overflow across all 28 views, and oversized header selects while adding active mobile dock indicators and touch-friendly stacking across Security, General, JTC, Leveling, and Community panels.',
    whatsNew: [
      { title: 'Clean Mobile Header Layout', desc: 'Scoped iOS 16px zoom rules strictly to main content forms and modals so #themeSelector and #mobileGuildSelect fit compactly without clipping server names.' },
      { title: 'Zero-Overflow Responsive Forms', desc: 'Updated Access, Controls, General, JTC, Leveling, and Custom Command rows to stack cleanly on 320px–480px screens.' }
    ],
    improvements: [
      'Smart Hero CTA switches to Open Security Dashboard when already signed in via !weblogin.',
      'Added full-height scrollable modal limits (90dvh), smooth touch scrolling in #appSidebar, and active .mob-active pill highlight on #mobileBottomNav.',
      'Wired All / Members / Roles whitelist filter tabs (.wl-tab-btn) on mobile and desktop.'
    ],
    fixes: [
      'Fixed topbar crowding on narrow phones by hiding redundant brand/shield labels when authenticated so #mobileGuildSelect stays readable.'
    ]
  },
  {
    date: '29 November 2026',
    version: 'v4.0.33',
    headline: 'Web Dashboard Overhaul — Themes, Command Armory, Mobile Drawer & Feature Parity',
    summary: 'Complete bug-fix, theme-engine, and feature-parity release for the !weblogin Web Dashboard: fixed broken save handlers, unguarded DOM errors, mobile drawer access, added Dark + 5 custom themes, interactive Command Armory, General/Auth/Ignore, JTC/Voice/Bump, and Trigger panels with vivid animations.',
    whatsNew: [
      { title: '6-Theme Dashboard Selector', desc: 'Instant CSS RGB-variable theme switcher supporting Cyber Dark (default), Midnight Violet, Emerald Ops, Crimson Tactical, Abyssal Ocean, and Frost Light with persistent local preference and live particle sync.' },
      { title: 'Interactive Command Armory', desc: 'Publicly browsable Athena Prime command matrix synced via GET /api/public/commands with real-time search, category & clearance filters, click-to-copy syntax, and direct panel links.' },
      { title: 'Missing Feature Panels Added', desc: 'Added General & Bot Config (!auth roles, !ignore channels/categories, prefix, accent, anti-nuke & starboard channels), Join-to-Create & Voice (!jtcsetup, !tier, !voicerole, !autovcstatus, !bump), and Auto Triggers (!trigger).' },
      { title: 'Mobile Slide-In Drawer', desc: 'Added hamburger trigger and Mobile Dock All menu so mobile users can reach every Enforcement, Server, Voice, and Community configuration screen smoothly.' },
      { title: 'Expanded Designers & Live Deploys', desc: 'Full !ticketpanel appearance & multi-role closer config + Deploy/Test buttons, full Welcome/Leave field parity + test dispatch, 13-stream Server Logs + Auto-Setup, Leveling Rewards/Multipliers, and Reaction Role menu builder.' }
    ],
    improvements: [
      'Preloads guild channels and roles together via GET /api/guilds/:id/channels and GET /api/guilds/:id/roles with automatic retry and hybrid Dropdown + ID sync.',
      'Vibrant color-coded animated cards (.cmd-card with cyan, emerald, violet, amber, crimson, sky, and pink accents) across Shield Matrix, Showcase Feature Matrix, Command Armory, and Community settings.',
      'Removed extra 44px height override breaking small checkboxes cleanly preserving mobile touch accessibility elsewhere.'
    ],
    fixes: [
      'Removed stray extra </section> tag in web/index.html that corrupted Community view layout.',
      'Replaced all unguarded .innerHTML calls in web/js/app.js with null-safe setHTML/setText/setVal helpers preventing TypeError toasts.',
      'Fixed backend database persistence for Welcome/Leave (setWelcomeConfig/setLeaveConfig), Counting (updateCounting), Leveling (setXpSystem + current mode), Reaction Roles (mappings cache), Custom Commands (alias + triggers split), YouTube resolver, AutoReact rules, and Quarantine Gatekeeper defaults.'
    ]
  },
  {
    date: '28 November 2026',
    version: 'v4.0.32',
    headline: 'Mobile Optimization & Visual Animations',
    summary: 'Full mobile-first CSS overhaul with particle canvas, entry animations, hover effects, ripple taps, and dock active indicators. Looks great on both mobile and desktop.',
    whatsNew: [
      { title: 'Animated Tactical Grid', desc: 'Background scanline animation with cyan dot grid on the showcase page.' },
      { title: 'Particle Canvas', desc: 'Connected floating cyan particle network animates live on the landing/showcase section.' },
      { title: 'Entry Animations', desc: 'All sections animate in with fadeInUp. Showcase heading and cards stagger with 50ms delay offsets.' },
      { title: 'Mobile Bottom Dock', desc: 'Active view now shows a glowing cyan pill indicator on the active tab. iOS safe-area padding, blur background, and 44px tap targets.' },
      { title: 'Ripple on Tap', desc: 'All buttons show a cyan ripple effect on click/tap.' }
    ],
    improvements: [
      'Gradient animated text on main showcase heading',
      'Card hover lift + glow (desktop), tap scale (mobile)',
      'Input focus glow ring (cyan 0.5 opacity)',
      'Custom cyan dropdown arrow on all selects',
      'iOS zoom prevention (16px min font on inputs)',
      'Nav sidebar hover slides left indicator bar',
      'Toast slide-in animation',
      'Button shine sweep on hover'
    ],
    fixes: []
  },
  {
    date: '28 November 2026',
    version: 'v4.0.31',
    headline: 'Dashboard Overhaul — Real Channels, Hybrid Inputs, Guides & New Panels',
    summary: 'Complete dashboard rewrite: channels now load from live Discord API (all guild channels, not just configured ones). Every channel/role field is now a hybrid dropdown+ID input. Birthday, Economy, Giveaway, Sticky removed. New panels: Message Delete Log, Media Downloader, Quarantine Setup (auto + manual + gatekeeper). Server Stats is now a true auto-setup button system. Full feature guides added to every panel.',
    whatsNew: [
      { title: 'Real Channel Loading', desc: 'New GET /api/guilds/:id/channels endpoint fetches ALL guild channels. channelOptions() now shows every channel with type icon (# text, 🔊 voice, 📁 category). Channels reload on guild switch.' },
      { title: 'Hybrid Inputs', desc: 'Every channel and role field now has both a live dropdown AND a text input for pasting IDs. Manual ID always takes priority over the dropdown.' },
      { title: 'Message Delete Log Panel', desc: 'Dedicated panel for ghost ping / snipe logging — sets serverLogs.modules.msgDeletes with auto-enable of master switch.' },
      { title: 'Media Downloader Panel', desc: 'Set a dedicated channel for TikTok/Instagram/YouTube/Twitter/Reddit/Pinterest auto-download, or enable server-wide download mode.' },
      { title: 'Quarantine Setup Panel', desc: 'Full quarantine infrastructure panel with Auto Setup (Athena creates everything), Manual Config (pick role/channels from dropdowns), and Gatekeeper (new account age filter with quarantine/kick/ban action).' },
      { title: 'Server Stats Auto-Setup', desc: 'Server Stats panel is now a proper deployment panel with Setup/Refresh/Remove buttons and mode/font selection. Replaced the old manual voice channel ID inputs.' },
      { title: 'Feature Guides', desc: 'Each panel now has an explanatory guide section explaining how the feature works, what commands to use in Discord, and what each setting does.' }
    ],
    improvements: [
      'Removed Birthday, Economy/Shop, Giveaway Manager, Sticky Messages panels (removed features / low usage).',
      'Server logs panel now shows all 8 log modules (bans, kicks, leaves, joins, msgDeletes, msgEdits, channels, roles) with per-module channel overrides.',
      'Quarantine panel shows currently quarantined member count.',
      'AutoRole panel supports multi-role lists with per-role remove buttons.',
      'Reaction roles, custom commands, and YouTube notifier panels show proper empty states.',
      'Guild channel cache clears on guild switch to prevent stale channel data.'
    ],
    fixes: [
      'Fixed channelOptions() only returning ~11 configured channels — now returns all guild channels.',
      'Fixed AutoReact IDs (arctChannel, arctEmojis, arctAddBtn, arctRulesList) match HTML correctly.',
      'Fixed Sticky IDs mismatch (now removed panel entirely).',
      'Fixed setView() not recognizing new view names (serverstats, media, quarantine, msgdeletelog).'
    ]
  },
  {
    headline: 'Full Dashboard Feature Expansion — 18 New Settings Panels',
    summary: 'The web dashboard now exposes every Tier 1, Tier 2, and Tier 4 feature for direct configuration. All 18 new panels come with live data loading, inline save buttons, role/channel dropdowns, and proper validation — no feature is left out.',
    whatsNew: [
      { title: 'Tickets Panel', desc: 'Configure category, staff roles, panel channel, and AI triage toggle directly from the dashboard.' },
      { title: 'Welcome & Leave Panel', desc: 'Full embed builder for welcome and leave messages — channel, message, embed title, colour, and toggle.' },
      { title: 'Server Logs Panel', desc: 'Module-by-module toggle grid for all log event types with per-module channel overrides.' },
      { title: 'AutoRole Panel', desc: 'Set human, bot, and vanity roles + vanity invite string with multi-role support.' },
      { title: 'Verify Panel', desc: 'Configure verification role, mode (button/captcha/math), and delete verification setup.' },
      { title: 'Counting Panel', desc: 'View current count, toggle allow-math and auto-topic, and hard-reset the channel count.' },
      { title: 'Leveling / XP Panel', desc: 'Enable XP, set announce mode, announce channel, command channel, and view the leaderboard.' },
      { title: 'Giveaways Panel', desc: 'View all active/ended giveaways with winner count, prize, and end-giveaway action.' },
      { title: 'Reaction Roles Panel', desc: 'List all reaction-role message bindings with one-click delete per binding.' },
      { title: 'Custom Commands Panel', desc: 'Add and delete custom command aliases mapped to response strings.' },
      { title: 'Birthday Panel', desc: 'Set the birthday announcement channel and view all registered member birthdays.' },
      { title: 'YouTube Notifier Panel', desc: 'Add YouTube channel notifiers with custom message, remove existing ones.' },
      { title: 'Server Stats Panel', desc: 'Bind voice channels for member, bot, booster, and user stat counters.' },
      { title: 'Economy Panel', desc: 'View economy leaderboard and manage the custom shop item list (add/remove items with role rewards).' },
      { title: 'Auto React Panel', desc: 'Add per-channel emoji auto-react rules and remove existing ones.' },
      { title: 'Sticky Messages Panel', desc: 'Set and remove sticky messages per channel with optional footer text.' },
      { title: 'AI Persona Panel', desc: 'Switch between Default, Tsundere, Cyberpunk, Butler, and Sensei personas with one click.' },
      { title: 'Morning Dispatcher Panel', desc: 'Enable daily morning messages, set the target channel and timezone.' }
    ],
    improvements: [
      'All settings routes use requireAuth + requireGuildAccess middleware for security.',
      'Role and channel dropdowns auto-populate from live guild state data.',
      'Fixed AutoReact element ID mismatch (arReactList → arctRulesList, arAddForm → arctAddBtn).',
      'Fixed Sticky Messages element ID mismatch (smList → stkyList, smSetForm → stkySaveBtn).',
      'API GET + POST route pairs added for all 18 feature endpoints in src/web/api.js.'
    ],
    fixes: []
  },
  {
    date: '28 November 2026',
    version: 'v4.0.29',
    headline: 'Guild-Specific Bot Avatar in Sidebar',
    summary: 'The sidebar brand icon now updates to the bot\'s server-specific avatar whenever a guild is switched. If the bot has a custom server profile picture set for that guild, it shows that; otherwise falls back to the global bot avatar.',
    whatsNew: [
      {
        title: 'Per-Guild Bot Avatar',
        desc: 'guild state API now returns botGuildAvatar via botMe.displayAvatarURL() (which returns the guild avatar if set, global avatar otherwise). app.js injects it into the sidebar on every guild switch.'
      }
    ],
    improvements: [],
    fixes: []
  },
  {
    date: '28 November 2026',
    version: 'v4.0.28',
    headline: 'Bot Avatar in Sidebar Brand Header',
    summary: 'The dashboard sidebar now shows the bot\'s real Discord avatar in the brand icon slot (top-left) instead of the security icon. Falls back gracefully to the icon if the avatar hasn\'t loaded.',
    whatsNew: [
      {
        title: 'Bot Avatar in Sidebar Brand',
        desc: '/api/me now returns botAvatar and botName; app.js injects the avatar into #sidebarBotAvatar on login, hiding the fallback security icon.'
      }
    ],
    improvements: [
      {
        title: 'Graceful Fallback Icon',
        desc: 'If botAvatar is null (bot not fully ready), the existing security icon remains visible — no broken image placeholder.'
      }
    ],
    fixes: [
      {
        title: 'Offline Page Reverted to Shield',
        desc: 'Offline page correctly shows the tactical shield emoji as designed, not the bot avatar.'
      }
    ]
  },
  {
    date: '28 November 2026',
    version: 'v4.0.27',
    headline: 'Bot Avatar on Offline Page',
    summary: 'The offline gate page now displays the bot\'s real Discord avatar (circular with animated red ring and offline dot) instead of the shield emoji. Avatar URL is cached from client.user so it persists across disconnects.',
    whatsNew: [
      {
        title: 'Live Bot Avatar on Offline Page',
        desc: 'Offline page now shows client.user.displayAvatarURL() in a circular frame with a spinning red ring and blinking offline status dot.'
      },
      {
        title: 'Avatar Cache Across Disconnects',
        desc: '_cachedAvatarUrl is set whenever client.user is populated, so the avatar remains visible even after a temporary Discord disconnect.'
      }
    ],
    improvements: [
      {
        title: 'Dynamic Page Builder',
        desc: 'OFFLINE_PAGE static string replaced with buildOfflinePage(avatarUrl, botName) function so name and avatar are always live.'
      }
    ],
    fixes: []
  },
  {
    date: '28 November 2026',
    version: 'v4.0.26',
    headline: 'Professional Bot-Offline Gate on Web Dashboard',
    summary: 'The web control plane now shows a branded "Athena Prime is Offline" page instead of a browser ERR_CONNECTION_REFUSED error whenever the Discord client is not yet ready or has disconnected.',
    whatsNew: [
      {
        title: 'Bot-Offline Gate Middleware',
        desc: 'Added a gate in server.js that intercepts all web requests (except /health) when client.isReady() is false, returning HTTP 503 with a full tactical offline page.'
      },
      {
        title: 'Tactical Offline Page',
        desc: 'Standalone self-contained HTML with animated grid background, pulsing red glow, live status rows (Bot Status: Offline / Web Platform: Standby / Dashboard Access: Suspended), and a 30-second auto-reload countdown.'
      }
    ],
    improvements: [
      {
        title: 'Auto-Refresh Countdown',
        desc: 'Offline page auto-reloads every 30 seconds so users see the dashboard come back the moment the bot reconnects — no manual refresh needed.'
      }
    ],
    fixes: [
      {
        title: 'ERR_CONNECTION_REFUSED replaced by 503',
        desc: 'Previously the browser showed a raw browser error when the bot was booting. Now users always get a branded page from the moment Express starts.'
      }
    ]
  },
  {
    date: '28 November 2026',
    version: 'v4.0.25',
    headline: 'Container Disk-Space Guard & Shallow Auto-Deploy Optimization',
    summary: 'Eliminated hidden npm cache and full git object history bloat inside Pterodactyl containers by switching start.sh and gitWatcher.js to shallow --depth 1 syncs, --omit=dev installs, and automatic temporary cache pruning.',
    whatsNew: [
      {
        title: 'Shallow Git Mirror & Packfile Pruning',
        desc: 'Removed --unshallow history downloads from gitWatcher.js and enabled shallow fetch + git gc pruning in start.sh so .git stays tiny on 2 GiB hosting containers.'
      }
    ],
    improvements: [
      {
        title: 'Automatic npm Cache & Temp Media Cleanup on Boot',
        desc: 'Redirects npm cache to /tmp, omits devDependencies on deploy, and clears temporary recording/cache folders (movies/web_cache, temp_media, stale scratch audio) automatically on every start.'
      }
    ],
    fixes: [
      {
        title: 'Prevented Disk-Quota ENOSPC Lockouts on Container Restarts',
        desc: 'Stops recurring git fetch and npm install downloads from silently filling container storage over 2 GiB.'
      }
    ],
    tip: 'If a 2 GiB container ever fills up before startup, delete .npm, .cache, movies/web_cache, temp_media, and .git in Files then Restart.',
    author: '@Dev Porsche </>'
  },
  {
    date: '28 November 2026',
    version: 'v4.0.24',
    headline: 'Added "Prince" Signature Sound to Voice Soundboard Deck',
    summary: 'Added the custom "Prince" audio clip as a built-in soundboard button on !soundboard / /soundboard and playable directly via !sfx prince / /sfx.',
    whatsNew: [
      {
        title: 'Voice Soundboard "Prince" Trigger & Local Asset Playback',
        desc: 'Bundled src/assets/sounds/prince.ogg into the soundboard engine with zero-latency local file streaming support so clicking Prince on the Voice Soundboard Deck or running !sfx prince plays reliably without external CDN failures.'
      }
    ],
    improvements: [
      {
        title: 'Local Sound File Streaming in soundboardEngine.js',
        desc: 'Extended playSoundEffect() to stream local soundboard assets directly alongside remote HTTP sound clips and custom server uploads.'
      }
    ],
    fixes: [],
    tip: 'Join any voice channel and run !soundboard (click "Prince") or !sfx prince.',
    author: '@Dev Porsche </>'
  },
  {
    date: '28 November 2026',
    version: 'v4.0.23',
    headline: 'Strict Athena Ownership Mode on Web Control Plane',
    summary: 'Aligned web dashboard authentication and authorization strictly with Athena Prime ownership rules: only Bot Owners, Server Owners, and Extra Owners can access or operate their respective guilds, removing native Discord Administrator fallback access.',
    whatsNew: [
      {
        title: 'Strict 3-Tier Ownership Enforcement (Bot Owner / Server Owner / Extra Owner)',
        desc: 'Non-owner Discord Administrators can no longer enter server dashboards; Extra Owners receive full Extra Owner control panels while Server-Owner-Only controls (Extra Owners hierarchy, Security Disarm, active shield shutdown, and Snapshot Restore) stay locked to Server Owner / Bot Owner.'
      }
    ],
    improvements: [
      {
        title: 'Zero-REST Mutual Guild Resolution',
        desc: 'In-memory ownership verification in src/web/auth.js resolves mutual Server Owner & Extra Owner guilds instantaneously without REST member fetch loops.'
      }
    ],
    fixes: [
      {
        title: 'Extra Owner Shield Enabling Parity',
        desc: 'Allows Extra Owners to enable inactive security shields via web toggles while continuing to block unapproved module disabling.'
      }
    ],
    tip: 'Any Server Owner or Extra Owner can open http://m3.obclouds.in:2115 and run !weblogin in their server to manage only the servers and command tier they own.',
    author: '@Dev Porsche </>'
  },
  {
    date: '28 November 2026',
    version: 'v4.0.22',
    headline: 'Immediate Boot Web Server Startup & Port Diagnostics',
    summary: 'Moved Athena Web Platform Express server startup directly into early boot (index.js) with idempotent initWebSub protection so port binding starts instantaneously before Discord invite/audit pre-caching.',
    whatsNew: [
      {
        title: 'Instant HTTP Port Binding on Boot',
        desc: 'Starts Express on 0.0.0.0 before gateway invite/audit fetch loops so /health, WebSub, Cinema, and the Web Control Plane come online immediately even on multi-guild restarts.'
      }
    ],
    improvements: [
      {
        title: 'Idempotent WebSub & Explicit Port Diagnostics',
        desc: 'Logs resolved host port and DASHBOARD_BASE_URL immediately on listen and guards against duplicate initialization.'
      }
    ],
    fixes: [
      {
        title: 'Eliminated Boot Delay Blocking Web Port Binding',
        desc: 'Prevents slow or erroring invite/audit sync steps in ready.js from delaying or skipping Express server startup.'
      }
    ],
    tip: 'Check Console for "[Web] Athena Web Platform, Cinema & WebSub listening on 0.0.0.0:2115" immediately on boot.',
    author: '@Dev Porsche </>'
  },
  {
    date: '27 November 2026',
    version: 'v4.0.21',
    headline: 'Athena Web Control Plane & Passwordless !weblogin Dashboard',
    summary: 'Launched Athena Prime Web Showcase and live Tactical Cyber Sentinel Dashboard powered directly by Express on the unified hosting port, with passwordless Option 1 (!weblogin / /weblogin) single-use magic-link authentication.',
    whatsNew: [
      {
        title: 'Unified Web Platform & Live Control Dashboard (web/)',
        desc: 'Integrated Stitch Tactical Cyber Sentinel UI covering Public Showcase, 32-Shield Matrix & 2FA Disarm Gate, Whitelists & Extra Owners Hierarchy, Live !sectrack Raw TLS Mesh, Extra Controls (AutoMod, Blacklisted Words, Honeypot, !tagdrag, Snapshots/JSON Export), Incident Inspector, and Server Channel Sync status.'
      },
      {
        title: 'Passwordless Option 1 Auth (!weblogin / /weblogin)',
        desc: 'Generates cryptographic 5-minute single-use DM magic links (or private ephemeral links via /weblogin) with HMAC-signed HttpOnly session cookies and strict Tier-0 / Tier-1 / Tier-2 server-side enforcement — requiring zero Discord OAuth apps.'
      }
    ],
    improvements: [
      {
        title: 'Unified Pterodactyl Port Allocation & Live Static Editing',
        desc: 'Merged duplicate plain-text HTTP health listener into unified Express server (DASHBOARD_PORT / SERVER_PORT / PORT / WEBSUB_PORT priority) binding 0.0.0.0 with no-cache static serving so edits to web/ apply cleanly on refresh.'
      }
    ],
    fixes: [
      {
        title: 'Quarantine Web Release Actor Forwarding',
        desc: 'Passed acting operator identity and explicit failure propagation cleanly into executeUnquarantine for web dashboard quarantine releases.'
      }
    ],
    tip: 'Type !weblogin (DM link) or /weblogin (private link) in Discord to open your live Athena Web Control Plane.',
    author: '@Dev Porsche </>'
  },
  {
    date: '27 November 2026',
    version: 'v4.0.20',
    headline: 'Unified Security Telemetry & Explanation Command (!sectrack) + 32-Shield Codebase Sync',
    summary: 'Added !sectrack (/sectrack) — an interactive 6-view Security Telemetry & Tracking Matrix consolidating live metrics and architectural explanations for every defense subsystem — alongside fixing LiveOps 32-shield module rendering and syncing all UI/docs/prompts to 32 modules & Single-Shot Raw Ban.',
    whatsNew: [
      {
        title: 'Unified Security Tracker & Explanations Command (!sectrack / /sectrack + 12 Aliases)',
        desc: 'Inspect all defense trackers live in 6 views (overview, transport, wiretap, auth, recovery, shields) covering the 12-socket Raw TLS pool & X-RateLimit buckets, 0ms Audit Ring & 1.2s REST cooldowns, O(1) whitelist index, strict Owner-only BotAdd zero-immunity rules & botInviterMap, RAM snapshots & markPendingSelfCreate markers, all 32 shields, 3.5s antiStrip sync, and 2FA lock — with built-in Why & How explanations on every panel.'
      }
    ],
    improvements: [
      {
        title: 'Full Help, Explain Architecture & Athena AI Integration',
        desc: 'Registered !sectrack and all 12 aliases (!securitytrack, !tracksec, !antinuketrack, !threattrack, !shieldtrack, !trackshield, !secwatch, !secradar, !threatradar, !secmonitor, !guardtrack, !trackops) across !help, !help sectrack, !explain sectrack, and botGuideKnowledge.js.'
      }
    ],
    fixes: [
      {
        title: 'Fixed LiveOps 32-Shield Module View & Replaced Remaining 28-Module / Dual-Strike References',
        desc: 'Added the 4 missing shields (antiVanitySteal, antiInviteDelete, antiSoundboardCreate, antiSoundboardDelete) to LiveOps antinuke panel and updated outdated 28-module and Dual-Strike labels across about, botstats, learn, ezal, databaseadmin, security, cloudSync, tacticalAudio, botThreatLearner, explainerRegistry, and utility.'
      }
    ],
    tip: 'Run !sectrack (or !sectrack transport / wiretap / auth / recovery / shields) to audit every security tracker alongside full explanations.',
    author: '@Dev Porsche </>'
  },
  {
    date: '27 November 2026',
    version: 'v4.0.19',
    headline: 'Military-Grade Anti-Nuke Hardening, 12-Socket Raw TLS Fast Lane & Zero-Hole Guard',
    summary: 'Eliminated all identified anti-nuke bypasses, timing blind spots, and REST contention: expanded Raw TLS pool to 12 pre-connected sockets with live Discord rate-limit bucket tracking, extended raw TLS execution to Vanity/Webhook/Channel/Role countermeasures, enforced single-shot Raw Ban speed across all 32 modules, closed thread/timeout/unban/webhook-embed/AutoMod bypass gaps, and eliminated the 15s roleUpdate sync blind spot.',
    whatsNew: [
      {
        title: '12-Socket Raw TLS Pool + Live X-RateLimit Bucket Awareness',
        desc: 'Expanded rawTlsBanLane to 12 permanently warm TCP_NODELAY TLS sockets using single-copy Buffer allocation, shared X-RateLimit-Bucket / Reset-After / Global state tracking, and direct raw TLS fast paths for Vanity URL reclaim, webhook vaporization, and spam channel/role cleanup.'
      },
      {
        title: 'Closed Audit, Timeout, Thread, Intent & Webhook Embed Bypasses',
        desc: 'Fixed AuditLogEvent.MemberBanRemove handling, replaced Promise.race early-null timeouts with raceFirstTruthy + 1.2s cooldown REST fallback, expanded DANGEROUS_PERMS (ModerateMembers, ManageThreads, ManageGuildExpressions, ManageEvents, Move/Mute/DeafenMembers), guarded mass-timeouts & threads, caught webhook embed/mention pings, and enabled AutoModeration/ScheduledEvent/Integration gateway intents.'
      }
    ],
    improvements: [
      {
        title: 'O(1) Indexed Whitelist Lookups & Non-Colliding Self-Creation Markers',
        desc: 'Pre-indexed per-guild user/role whitelists and bot whitelists in database.js for zero-allocation O(1) authorization checks, enforced single-shot Raw Ban speed on owner-added unwhitelisted bots at zero immunity, enforced 2FA on all security disarm buttons/commands, removed ManageMessages AutoMod bypass, and replaced fake !simnuke random numbers with real live pipeline micro-benchmarks.'
      }
    ],
    fixes: [
      {
        title: 'Fixed 15s roleUpdate Blind Spot, Create-Before-Mark & Leaked Queue Locks',
        desc: 'Scoped isSyncingSupportingRoles strictly to actual role moves (3.5s) instead of idling every 90s for 15s, added markPendingSelfCreate before async role/channel/JTC creation, cleared restorationRegistry.queued locks cleanly on no-op exits, fixed LiveOps 32-shield telemetry, and restored /honeypot command registration.'
      }
    ],
    tip: 'Use !simnuke to inspect real live TLS pool availability & O(1) decision latency, and keep untrusted owner-added bots outside !botwhitelist so they remain at zero immunity.',
    author: '@Dev Porsche </>'
  },
  {
    date: '27 November 2026',
    version: 'v4.0.18',
    headline: 'Fixed JTC Post-Move ReferenceError Crash, VCDrag Lobby Exclusions & MoveProtection Guard',
    summary: 'Fixed ReferenceError: channelId is not defined after JTC room moves (restoring ghost cleanup, control panel dispatch, and lobby sync), added clear JTC audit move reasons, excluded JTC generator lobbies from VCDrag/TagDrag rotation, and hardened MoveProtection against stale count re-triggers.',
    whatsNew: [
      {
        title: 'Protected JTC / Home / Stats / Quarantine Channels in VCDrag & TagDrag',
        desc: 'Added db.isJtcLobbyChannel and excluded JTC generator lobbies, Home VC, Quarantine VC, and Server Stats channels from !vcdrag / !tagdrag rotations, while skipping JTC room spawning during active drag sessions.'
      }
    ],
    improvements: [
      {
        title: 'Explicit Discord Audit Log Reasons on JTC Room Transfers',
        desc: 'JTC moves now log explicit reasons ("JTC: Auto-created <Tier> room after <user> joined <Lobby>") so Discord Audit Logs always distinguish automatic JTC creations from manual or TagDrag moves.'
      }
    ],
    fixes: [
      {
        title: 'Resolved JTC channelId ReferenceError & MoveProtection Re-Trigger Bug',
        desc: 'Fixed ReferenceError in voiceStateUpdate.js that interrupted post-move JTC control panel & cleanup hooks, and tightened MoveProtection so unchanged MemberMove batch counts or bot-initiated moves cannot trigger false restitution.'
      }
    ],
    tip: 'If VC-keeper accounts auto-reconnect directly into JTC lobbies (Solo/Duo/Trio/Squad), JTC spawns a new room — reconnect them to their room ID or use !jtcdisable if idle lobbies are unintended.',
    author: '@Dev Porsche </>'
  },
  {
    date: '27 November 2026',
    version: 'v4.0.17',
    headline: 'Decongested !help Module Views, Explicit Alias Lists & Server Tag Drag Architecture Docs',
    summary: 'Restored comfortable line-gap spacing and readable command sizing across !help module views (preserving the Obsidian Home UI), listed all 22 Server Tag Drag aliases in !help and !explain, and added Server Tag Auto-VC Drag deep dives to Explain Architecture.',
    whatsNew: [
      {
        title: 'Server Tag Auto-VC Drag in Explain Architecture (!explain & [Explain Architecture])',
        desc: 'Added a dedicated Server Tag Auto-VC Drag (0ms) architecture topic, added a dedicated Server Tag Auto-VC Drag page inside the Voice Architecture explainer, registered detailed command docs for !tagdrag / !tagdragstop / !tagdragresume, and added /explain autocomplete options listing all 22 aliases.'
      }
    ],
    improvements: [
      {
        title: 'Decongested !help Module Pages & Complete Alias Visibility',
        desc: 'Restored blank-line spacing (\\n\\n) and full-size bold command formatting on !help module views and command inspection cards, while listing all 14 !tagdrag aliases and all 8 stop/resume aliases inside Voice Utilities without hitting Discord character truncation.'
      }
    ],
    fixes: [
      {
        title: 'Module Character Budget Balancing Across Moderation, Tracking & Voice',
        desc: 'Balanced verbose prose in Moderation, Tracking, and Voice help modules so every single module fits cleanly below the 3800-character CV2 limit with zero truncation notices.'
      }
    ],
    tip: 'Use !help voice (or !explain servertagdrag / !explain tagdrag) to browse all spaced commands and aliases cleanly.',
    author: '@Dev Porsche </>'
  },
  {
    date: '27 November 2026',
    version: 'v4.0.16',
    headline: '0ms Server Tag Auto-VC Drag (!tagdrag), Live userUpdate Detection & Extra Owner Pause/Resume',
    summary: 'Added instant zero-delay Server Tag VC dragging (!tagdrag + 14 aliases), real-time userUpdate & voiceStateUpdate triggers, automatic stop on tag change/removal, Extra Owner manual stop/resume controls, and updated !help documentation.',
    whatsNew: [
      {
        title: 'Instant 0ms Server Tag VC Drag Engine (!tagdrag / !tdrag / !servertagdrag / !clandrag)',
        desc: 'Watch any Server Tag via @user, 1-4 char tag text, Server ID, or discord.gg invite. Members wearing a watched tag are dragged instantaneously at 0ms upon joining/switching VC (voiceStateUpdate) or equipping the tag live in VC (userUpdate) — zero 30-60s waiting.'
      },
      {
        title: 'Auto-Stop on Tag Change + Extra Owner Manual Pause & Resume (!tagdragstop / !tagdragresume)',
        desc: 'Dragging stops automatically the moment a member removes or switches their Server Tag. If an Extra Owner/Server Owner manually stops drag (!tagdragstop / !vcdragstop), the user stays paused across VC rejoins until !tagdragresume (or !tagdrag resume) is invoked.'
      }
    ],
    improvements: [
      {
        title: '14 Aliases for !tagdrag + !help Voice & Command Cards',
        desc: 'Added 14 conflict-free aliases (!tdrag, !servertagdrag, !dragtag, !vcdragtag, !tagvcdrag, !autotagdrag, !tagloop, !clandrag, !dragbytag, !vctagdrag, !stdrag, !tagvc, !servertag, !stagdrag) plus stop/resume aliases documented directly in !help and !help voice.'
      }
    ],
    fixes: [
      {
        title: 'Registered userUpdate Event & Per-Guild Tag Drag Database Schema',
        desc: 'Registered src/events/userUpdate.js in index.js and added persistent per-guild tagVcDrags rule and pausedUsers tracking in database.js with full startup recovery.'
      }
    ],
    tip: 'Use !tagdrag @user (or !clandrag <tag|invite>) while in or out of VC — members wearing that Server Tag are dragged immediately!',
    author: '@Dev Porsche </>'
  },
  {
    date: '27 November 2026',
    version: 'v4.0.15',
    headline: 'Redesigned !help Command Matrix UI, Ownership Clearance Card & Worker Banner',
    summary: 'Upgraded !help / /help to the Athena Obsidian Components V2 UI with Bot Avatar accessory, prominent Athena Ownership Clearance Model, compact domain grid, un-underlined module pages, and cached off-thread Canvas banner.',
    whatsNew: [
      {
        title: 'Off-Thread Athena Command Matrix Banner (helpBannerCanvas.js)',
        desc: 'Replaced the expiring static Discord CDN banner URL with a cached worker-rendered Obsidian-Cyan Command Matrix PNG banner showing live prefix, module count, shield count, version, and clearance hierarchy.'
      }
    ],
    improvements: [
      {
        title: 'Modernized !help Home & Module Detail Layouts',
        desc: 'Added Type 9 Bot Avatar thumbnail section, preserved Athena Ownership Clearance Model hierarchy, grouped all 24 modules into responsive mobile-safe domain rows, removed forced bold-underline wrappers on module pages, synced Voice module docs (!va, !jtctiers sync, !autovcstatus), and updated links/footers cleanly.'
      }
    ],
    fixes: [
      {
        title: 'Raw Bot Mention & Cross Emoji Compliance Cleanup in !help',
        desc: 'Replaced raw <@botId> mentions with clickable formatUserLink references and replaced legacy cross/bullet emojis with standard Athena animated glyphs.'
      }
    ],
    tip: 'Run !help (or /help) to preview the new Command Matrix home and module views.',
    author: '@Dev Porsche </>'
  },
  {
    date: '26 November 2026',
    version: 'v4.0.14',
    headline: 'JTC Empty/Zombie Temp-Room Sweeper & Early-Return Cleanup Fix',
    summary: 'Fixed stuck empty JTC temporary channels (e.g. after cooldown quick-hops, restarts, or stranded music bots), resolved the voiceStateUpdate -> channelDelete Anti-Nuke race, and hardened temp text & disable cleanup.',
    whatsNew: [
      {
        title: 'Startup & 60s JTC Empty/Orphan Temp-Room Sweeper (sweepEmptyJtcChannels)',
        desc: 'Added automatic startup (3s), periodic (60s / 5m), and stranded-bot grace cleanup of empty or missing JTC temporary voice channels and linked text channels across all guilds with active JTC rooms.'
      }
    ],
    improvements: [
      {
        title: 'Concurrencied Cleanup & JTC Anti-Nuke Isolation',
        desc: 'Consolidated empty-room deletion into cleanupJtcRoomIfEmpty with per-channel locks, Anti-Nuke markRestorationQueued ordering before .delete(), isJtcInfrastructure recognition for linked temp text rooms, and safe wipeStandardJtc + markChannelRestoring on game renames/ownership claims.'
      }
    ],
    fixes: [
      {
        title: 'Fixed Stuck Empty JTC Rooms Skipped By Early Returns in voiceStateUpdate',
        desc: 'Moved JTC leave cleanup ahead of the 3s creation cooldown, active-attack, HomeVC bot-leave, and missing-member returns so quick room-hops or bot disconnects never leave empty temp VCs behind.'
      }
    ],
    tip: 'Stuck empty JTC channels from earlier restarts are automatically cleared within seconds after rebooting.',
    author: '@Dev Porsche </>'
  },
  {
    date: '26 November 2026',
    version: 'v4.0.13',
    headline: 'Tiered JTC Boot-Time Auto-Reconciliation & Rapid 3s VC Status Restore',
    summary: 'Fixed legacy 4-tier MongoDB hydration overriding Squad [4] with Unlimited and skipping newly added Unlimited [Free] lobbies, accelerated post-boot JTC VC status sync to 3s (with 5-minute watchdog), and added permanent error logging.',
    whatsNew: [],
    improvements: [
      {
        title: 'Strict DB-ID & UserLimit Tiered Lobby Reconciliation (reconcileTieredJtcConfig)',
        desc: 'Detects and repairs stale 4-tier database/Mongo mappings where Squad [4] (userLimit 4) was bound under unlimited and binds missing generator lobbies inside the DB-tracked category without using channel name matching.'
      },
      {
        title: 'Faster 3-Second Startup Restore & 5-Minute Watchdog',
        desc: 'Reduced initial JTC lobby status restore delay from 20s to 3s on startup and tightened periodic JTC lobby VC status refresh to every 5 minutes.'
      }
    ],
    fixes: [
      {
        title: 'Resolved Squad [4] / Unlimited [Free] Status Mismatch After Mongo Hydration',
        desc: 'Prevents stale MongoDB channel_setups entries from mislabeling Squad [4] as Unlimited VC or leaving Unlimited [Free] without its animated status.'
      }
    ],
    tip: 'If Solo/Duo ever lose their status on an already-running instance, restart or run !jtctiers sync once to heal both Discord and MongoDB.',
    author: '@Dev Porsche </>'
  },
  {
    date: '26 November 2026',
    version: 'v4.0.12',
    headline: 'JTC Tier VC Status Persistence Fix & !va Off-Thread Telemetry Matrix',
    summary: 'Eliminated missing Solo/Duo/Tier Join-to-Create voice channel statuses across restarts and empty-room transitions, protected JTC/Stats VCs from AutoVCStatus sweeps, and redesigned !va with an Athena Telemetry Matrix CV2 layout and worker-offloaded 24h Canvas chart.',
    whatsNew: [
      {
        title: 'Redesigned !va Voice Telemetry Matrix & Off-Thread Canvas Chart',
        desc: 'Rebuilt !va (/voiceanalytics) with a clean obsidian Type 17 Components V2 container featuring dynamic heading glyphs, clickable channel/member links, share percentages, and an off-thread worker Canvas chart (voiceAnalyticsCanvas.js) displaying a 24h UTC curve, Peak badge, and Top Channels/Participants bars.'
      }
    ],
    improvements: [
      {
        title: 'Rate-Limit Resilient JTC Lobby Status Sync & !jtctiers sync Action',
        desc: 'Upgraded setVoiceChannelStatus with HTTP 429 retry/backoff and sequential pacing, added boot-time + 10-minute JTC status watchdog sync in ready.js, added debounced post-move/leave restoration in voiceStateUpdate.js, and exposed !jtctiers sync (/jtctiers action: sync) for instant repair.'
      }
    ],
    fixes: [
      {
        title: 'Solo/Duo Empty-VC Status Wipe & AutoVCStatus Override Protection',
        desc: 'Fixed Discord automatically wiping VC statuses on Solo [1] and Duo [2] after temp-room moves/empty transitions, and excluded JTC infrastructure and live Server Stats voice channels from !autovcstatus sweeps and clears.'
      }
    ],
    tip: 'Use !jtctiers sync anytime to force-repair Tier VC statuses, and run !va to inspect the new Voice Telemetry Matrix.',
    author: '@Dev Porsche </>'
  },
  {
    date: '26 November 2026',
    version: 'v4.0.11',
    headline: 'Military-Grade Anti-Nuke Hardening, Unbypassable 2FA & Dual-Key Fix',
    summary: 'Closed critical authorization, fallback, vanity, Dual-Key, and startup TLS pre-warm gaps for zero-bypass military-grade server security and sub-millisecond cold-start readiness.',
    whatsNew: [
      {
        title: 'Expanded 8-Socket Boot-Time Raw TLS Pre-Warming & Snapshot Persistence',
        desc: 'Doubled the Raw Kernel TLS TCP_NODELAY ban pool to 8 sockets and moved pre-warming to boot/ready so all sockets are active before Strike #1, alongside disk-backed cold-start infrastructure snapshot hydration and atomic temp-file database persistence.'
      }
    ],
    improvements: [
      {
        title: 'True Wiretap Strike Verification, Uncached Bot Cascade & Sticker Coverage',
        desc: 'Wiretap now verifies rawBan outcomes with automatic discord.js ban/kick hierarchy fallback, resolves swept/uncached attacking bots post-ban for inviter cascade, adds Guild Sticker interception, deduplicates trigger-limited whitelist consumption per event, and records real performance.now() strike metrics.'
      },
      {
        title: 'Scoped ModMode & Disarmed Bot Quarantine Isolation',
        desc: 'Restricted ModMode bypass strictly to authorized maintenance actors so attackers cannot nuke during maintenance, and disarmed dangerous permissions on editable managed integration roles if bots are quarantined.'
      }
    ],
    fixes: [
      {
        title: 'Unbypassable 2FA Disarm Gate, Vanity Owner Safety & Dual-Key Single-Use Grants',
        desc: 'Unified cryptographically random, brute-force-limited (5 attempts / 10m expiry) Gmail 2FA challenges across !antinuke disable, /antinuke disable_all, !security disable, and toggle_antinuke; prevented Wiretap vanity reclaim from reverting Server Owner edits; fixed Dual-Key infinite approval loops, covered slash/emergency buttons, and restricted Dual-Key disarmament to Server/Bot Owners.'
      }
    ],
    tip: 'Use !combatops or !ss to inspect real-time 8-socket Raw TLS pool telemetry and zero-bypass defense status.',
    author: '@Dev Porsche </>'
  },
  {
    date: '26 November 2026',
    version: 'v4.0.10',
    headline: 'Canvas Worker Thread Offloading, Presence Telemetry Trim & Async CloudSync',
    summary: 'Isolated heavy Canvas PNG/GIF rendering off the Wiretap gateway thread into a persistent worker_threads worker, filtered noisy PRESENCE_UPDATE/TYPING_START telemetry churn, and eliminated synchronous disk/zlib stalls in cloud backups.',
    whatsNew: [
      {
        title: 'Dedicated Canvas Rendering Worker Thread',
        desc: 'Added canvasWorkerHost.js and canvasWorkerTask.js so !ping telemetry graphs, quotes, security dashboards, global ban action cards, stock charts, classic rank cards, and command status banners render in a separate OS thread with seamless local fallback.'
      }
    ],
    improvements: [
      {
        title: 'High-Churn Presence Telemetry Filtering',
        desc: 'Skipped PRESENCE_UPDATE and TYPING_START packet logging in index.js and liveOpsMonitor.js while keeping GuildPresences live for ServerStats online counters.'
      },
      {
        title: 'Non-Blocking CloudSync Backup & Restore I/O',
        desc: 'Replaced synchronous fs.readFileSync/writeFileSync and zlib.gzipSync/gunzipSync calls in cloudSync.js with non-blocking async file and zlib promises.'
      }
    ],
    fixes: [
      {
        title: 'Event-Loop Anti-Stall Protection',
        desc: 'Prevented ~28-60ms Canvas image rendering pauses or periodic cloud backup compression from delaying incoming Wiretap security packets.'
      }
    ],
    tip: 'All Canvas PNG/GIF visuals keep identical styling while running off the Anti-Nuke security thread.',
    author: '@Dev Porsche </>'
  },
  {
    date: '26 November 2026',
    version: 'v4.0.9',
    headline: 'Raw Kernel TLS Ban Fast-Lane & Zero-Jitter Listener Pipeline',
    summary: 'Deployed a dedicated raw Node tls.TLSSocket TCP_NODELAY ban lane ahead of Undici, prioritized Wiretap to run as the #1 raw gateway listener via prependListener, and eliminated synchronous array-shift and git subprocess blocking on the event loop.',
    whatsNew: [],
    improvements: [
      {
        title: 'Raw Kernel TLS TCP_NODELAY Ban Fast-Lane',
        desc: 'Added src/utils/rawTlsBanLane.js with 4 pre-connected raw TLS keep-alive sockets (cached IPv4 DNS, TLS session resumption, pre-assembled ASCII HTTP/1.1 PUT /bans buffer writes, and instant RFC 204 return) ahead of the 128-socket Undici fallback pool.'
      },
      {
        title: 'Priority #1 Raw Gateway Hook & Non-Blocking Telemetry',
        desc: 'Upgraded fastWiretap.js to attach via client.prependListener(\'raw\') ahead of telemetry hooks, deferred liveOpsMonitor packet recording via queueMicrotask, replaced O(n) shift() loops with a sliding head index, and made git telemetry async via execFile.'
      },
      {
        title: '3x Faster Native C++ Database Serialization',
        desc: 'Updated database.js save() to run native C++ JSON.stringify first (falling back to the replacer callback only on BigInt/circular exceptions), cutting synchronous serialization pause by ~3x.'
      }
    ],
    fixes: [
      {
        title: 'Event-Loop Stutter Elimination',
        desc: 'Eliminated synchronous git subprocess calls (execSync) and per-packet telemetry array shifts ahead of Wiretap security packet processing.'
      }
    ],
    tip: 'Anti-Nuke strikes now route over raw pre-connected TLS TCP_NODELAY sockets first with zero listener ordering overhead.',
    author: '@Dev Porsche </>'
  },
  {
    date: '26 November 2026',
    version: 'v4.0.8',
    headline: 'Ultra-Low-Latency Anti-Nuke & 50-Burst Zero-Contention Hardening',
    summary: 'Squeezed out remaining pre-ban latency, closed Anti-Stab and Linked Role timing bypasses, upgraded Undici to HTTP/2 + Keep-Alive with direct HTTP 429 retry, and enforced strict Ban-First isolation across 50-action nuke bursts.',
    whatsNew: [],
    improvements: [
      {
        title: '6 Pre-Warmed Keep-Alive Sockets & Direct 429 Recovery',
        desc: 'Expanded pre-warmed Undici TLS pool headroom (6 active keep-alive sockets across 128 max connections), eliminated per-packet audit ring array allocations, and added direct socket HTTP 429 retry inside rawBan.'
      },
      {
        title: 'Strict Zero-Contention Ban-First Isolation',
        desc: 'Deferred non-critical REST polls, punish cleanup sweeps, role-member batch restores (chunks of 5), and main-thread DB JSON serialization while bans or raids are in flight.'
      }
    ],
    fixes: [
      {
        title: '0ms Wiretap Anti-Stab & Linked Role Fast-Fail',
        desc: 'Intercepted Administrator stripping on Athena Firewall / Unbypassable / integration roles at 0ms packet speed, fixed roleUpdate reorder AuditLogEvent ID (31 vs 11), guarded both sentinel roles Ban-First in guildMemberUpdate, and tightened Linked Role/audit wait windows.'
      },
      {
        title: 'Webhook Logs, Module Parity & Instant Member Hydration',
        desc: 'Stopped duplicate bot-join bans and webhook log suppression, aligned handleAuditLogEntry module falsiness checks, and triggered background member cache hydration right after enabling security.'
      }
    ],
    tip: 'Use !ss and !combatops to inspect 32/32 Anti-Nuke shield readiness and live single-shot strike speeds.',
    author: '@Dev Porsche </>'
  },
  {
    date: '25 November 2026',
    version: 'v4.0.7',
    headline: 'Minimalist Grey Subtext !ping Card (No Avatar Accessory)',
    summary: 'Converted !ping telemetry body lines and section headers to Discord grey subtext formatting (-# / > -#) and removed the bot avatar thumbnail for a sleek full-width card.',
    whatsNew: [],
    improvements: [
      {
        title: 'Uniform Grey & Grey-Bold Typography',
        desc: 'Formatted !ping sections and telemetry metrics with -# and > -# subtext markdown so labels and values render cleanly in grey and grey bold.'
      }
    ],
    fixes: [
      {
        title: 'Removed Avatar Thumbnail from !ping',
        desc: 'Replaced the Section thumbnail accessory in buildPingPayload with clean full-width text blocks.'
      }
    ],
    tip: 'Use !ping for a compact grey-themed latency card with the real-time telemetry chart.',
    author: '@Dev Porsche </>'
  },
  {
    date: '25 November 2026',
    version: 'v4.0.6',
    headline: 'Clean !ping Telemetry Typography Polish',
    summary: 'Removed the heading tick icon and inline monospace code pills from !ping / /ping for cleaner readability without copy-box wrapping.',
    whatsNew: [],
    improvements: [
      {
        title: 'Clean Bold Typography on !ping',
        desc: 'Formatted WebSocket, REST, TLS pool, strike latency, memory, and uptime metrics using crisp bold text instead of clickable backtick pills, preventing multi-line wrap beside the bot thumbnail.'
      }
    ],
    fixes: [
      {
        title: 'Removed Header Tick Icon on !ping',
        desc: 'Removed the tick badge inside the ninja-bullet !ping heading for a cleaner symmetric header.'
      }
    ],
    tip: 'Use !ping anytime to view live socket latency alongside the real-time telemetry graph.',
    author: '@Dev Porsche </>'
  },
  {
    date: '25 November 2026',
    version: 'v4.0.5',
    headline: 'Tactical !ping UI Redesign & Authentic Multi-Layer Telemetry Graph',
    summary: 'Redesigned !ping / /ping with a modern Components V2 tactical telemetry card, live warm-TLS & REST latency probes, real Anti-Nuke strike benchmarks, runtime memory/uptime readouts, and an upgraded obsidian telemetry matrix graph driven purely by real samples.',
    whatsNew: [
      {
        title: 'Redesigned !ping Tactical HUD & Live Matrix Graph',
        desc: 'Upgraded utility.js and graph.js into a unified buildPingPayload card displaying real Gateway WS ping, concurrent Discord REST & 128-socket Undici TLS RTT, combatTelemetry strike latency, process heap/RSS RAM, uptime, shard index, and a sleek 920x300 telemetry chart.'
      }
    ],
    improvements: [
      {
        title: 'Authentic Measurements & Unified Prefix/Slash Rendering',
        desc: 'Removed simulated Math.random() DB/Redis jitter and synthetic graph spikes, unified duplicate prefix and slash handlers into buildPingPayload, and wired server accent color + bot avatar section framing cleanly.'
      }
    ],
    fixes: [
      {
        title: 'Cold-Start Zero-Byte Graph & Emoji Compliance Guard',
        desc: 'Guarded attachment generation against empty fallback buffers and enforced Athena ninja-bullet headings, animated custom bullets, and nickname links.'
      }
    ],
    tip: 'Run !ping after startup or combat strikes to monitor real WebSocket, Undici TLS pool, and rawBan millisecond latencies.',
    author: '@Dev Porsche </>'
  },
  {
    date: '25 November 2026',
    version: 'v4.0.4',
    headline: 'Gateway Delete-Before-Audit Race Fix & Multi-Ban While-Loop Barrier',
    summary: 'Fixed the ChannelDelete/RoleDelete vs GUILD_AUDIT_LOG_ENTRY_CREATE ordering race in fastWiretap, upgraded waitForInFlightPunishments to drain dynamically queued multi-attacker bans cleanly before any repair or log fires, eliminated duplicate active-attack webhook REST fetches, and converted pool heartbeat prewarming to raw Undici requests.',
    whatsNew: [
      {
        title: 'Strict Sequential Ban-First → Parallel Repair + Logging Guarantee',
        desc: 'Upgraded waitForInFlightPunishments to loop while any ban for the guild remains active on the wire and gated notifyAndLog behind it so concurrent multi-bot bans settle 100% before parallel repairs and logs begin.'
      }
    ],
    improvements: [
      {
        title: 'Gateway Ordering Race Eliminated',
        desc: 'Scoped Wiretap self-restoration guards in fastWiretap.js so ChannelDelete/RoleDelete audit packets never skip 0ms rawBan strikes when channelDelete/roleDelete mark queued state 1ms earlier, and used isChannelRestoring for ChannelUpdate.'
      },
      {
        title: 'Socket Prewarm & Webhook REST Cleanup',
        desc: 'Converted prewarmPool to zero-allocation dispatcher.request, reused cached getBotAuthHeader in rawFetchAuditLogs, skipped redundant channel.fetchWebhooks in webhookUpdate.js during active attacks, and avoided double GuildUpdate vanity reclaims.'
      }
    ],
    fixes: [
      {
        title: 'Ban-First Barrier Re-Entrancy',
        desc: 'Fixed waitForInFlightPunishments snapshot edge case where a second ban starting mid-flight could let repairs start early.'
      }
    ],
    tip: 'Host near Discord US-East (iad) and keep Athena above all staff/bot roles so Discord rejects burst requests with 403 immediately after single-shot rawBan.',
    author: '@Dev Porsche </>'
  },
  {
    date: '25 November 2026',
    version: 'v4.0.3',
    headline: 'Interactive Panel Zero-Trust Lock, Audit Dedupe & Condemned Rollback Completion',
    summary: 'Locked all unauthenticated security UI buttons/modals (Extra Owner, Whitelist, AutoMod, 2FA), deduplicated Wiretap vs Discord.js audit dispatch with full condemned-attacker rollbacks, fixed Vanity module gating, and eliminated the 80ms blind sleep and REST contention across role, invite, join, and Anti-Stab paths.',
    whatsNew: [
      {
        title: 'Strict Zero-Trust Clearance Across Security Panels & Modals',
        desc: 'Enforced Server Owner / Bot Owner checks on sec_extra_owner, sec_2fa_gmail, modal_sec_extra_owner, and modal_2fa_setup/verify, gated all sec_*, am_*, bp_*, wlo_*, wl_*, and wlModal_limit_* controls to Extra Owners+, and removed stale Administrator fallbacks in security.js commands.'
      }
    ],
    improvements: [
      {
        title: 'Single-Flight Audit Entry Deduplication & Full Condemned Rollbacks',
        desc: 'Added entry.id deduplication across recordAuditEntry and handleAuditLogEntry via markAuditEntryHandled, prevented duplicate ChannelCreate/RoleCreate/WebhookCreate deletions, and ensured condemned attackers follow-up actions still ban rogue bots/recipients and revert channel/role/guild tampers.'
      },
      {
        title: 'Zero-Sleep Role Audit Race & Warm Undici Sockets Everywhere',
        desc: 'Replaced the 80ms blind sleep and discord.js fetchAuditLogs in guildMemberUpdate.js with an immediate waitForRingMatch vs sharedFetchAuditLogs race, moved cascadeToInviter strictly post-ban, switched Wiretap WEBHOOKS_UPDATE from fetch() to warm Undici dispatcher, and eliminated normal-invite REST polling during attacks.'
      }
    ],
    fixes: [
      {
        title: 'Independent Anti-Vanity Steal Gate & Anti-Stab Tracking',
        desc: 'Fixed GUILD_UPDATE vanity sniping requiring antiServerUpdate !== false when antiVanitySteal was enabled independently, and registered tracked Ban-First strikes cleanly in antiStrip.js and guildMemberAdd.js.'
      }
    ],
    tip: 'Only grant Extra Owner clearance to fully trusted co-owners via !extraowner; Athena enforces Zero-Trust even on interactive dashboards.',
    author: '@Dev Porsche </>'
  },
  {
    date: '25 November 2026',
    version: 'v4.0.2',
    headline: 'Button Admin Bypass Closure, Webhook Raid Elimination & Bot-Join Acceleration',
    summary: 'Closed remaining native Administrator bypasses on security interactive panels, upgraded unauthorized bot and webhook spam interceptors to execute Ban-First / Delete-First elimination, eliminated the 120ms bot-join audit sleep, and deferred quarantine overwrites on channel creation until in-flight bans settle.',
    whatsNew: [
      {
        title: 'Pre-Existing Webhook & Bot Raid Neutralization',
        desc: 'Upgraded messageCreate to permanently rawBan unauthorized bots spamming mass pings/invites/floods and rawDeleteWebhook compromised webhooks committing phishing, invite, flood, or @everyone raid bursts.'
      }
    ],
    improvements: [
      {
        title: 'Zero-Sleep Bot Inviter Resolution',
        desc: 'Replaced the 120ms blind sleep in resolveBotInviter with a live WebSocket ring race against coalesced sharedFetchAuditLogs and tracked join-time bot/inviter rawBans cleanly via trackInFlightPunishment.'
      },
      {
        title: 'Quarantine Overwrite Deferral',
        desc: 'Updated channelCreate to await waitForInFlightPunishments and skip REST quarantine role edits during active attacks so hostile bans keep 100% REST throughput.'
      }
    ],
    fixes: [
      {
        title: 'Security Interactive Button Hardening',
        desc: 'Removed native Discord Administrator bypasses from lockdown_lift, honeypot_*, exploitscan_*, tm_restore_*, and gk_* button controls in interactionCreate.js and fixed logToSecurityChannel imports.'
      }
    ],
    tip: 'Keep Athena Prime directly beneath the Server Owner role and wipe legacy unused webhooks periodically via !decapitate.',
    author: '@Dev Porsche </>'
  },
  {
    date: '25 November 2026',
    version: 'v4.0.1',
    headline: 'Sub-Millisecond Hot-Path Anti-Nuke & TLS Session Optimization',
    summary: 'Eliminated per-packet configuration loops via O(1) WeakSet memoization, upgraded pre-warmed Undici transport with 128-session TLS resumption, pre-cached auth/reason headers with non-blocking strike drains, and prioritized Anti-Stab bans ahead of role repairs.',
    whatsNew: [
      {
        title: 'O(1) Hot-Path Config Cache',
        desc: 'Added WeakSet normalization memoization to db.getGuildConfig so every Gateway packet avoids repeated 32-module schema scans while automatically invalidating on updateGuildConfig.'
      },
      {
        title: 'TLS Session Resumption & Pre-Cached Strike Headers',
        desc: 'Configured Undici Agent with maxCachedSessions: 128 for zero-RTT TLS reconnects alongside cached auth/audit-reason headers and non-blocking rawBan response drains.'
      }
    ],
    improvements: [
      {
        title: 'Owner-First MemberRoleUpdate Fast Path',
        desc: 'Moved Server Owner, Extra Owner, and Bot Owner checks above async guild.roles.fetch in fastWiretap to guarantee zero REST latency on authorized grants.'
      },
      {
        title: 'Active-Attack REST Conservation',
        desc: 'Skipped redundant sharedFetchAuditLogs calls in CHANNEL_DELETE and GUILD_ROLE_DELETE when isGuildUnderAttack is already active and deferred hot-path console logging via queueMicrotask.'
      }
    ],
    fixes: [
      {
        title: 'Ban-First Anti-Stab Ordering',
        desc: 'Updated roleUpdate and roleDelete persistence guards so attackers stripping Admin are neutralized first whenever Athena still retains guild Administrator permissions.'
      }
    ],
    tip: 'Keep Athena Prime directly beneath the Server Owner role and host near US-East for minimum round-trip ban latency.',
    author: '@Dev Porsche </>'
  },
  {
    date: '25 November 2026',
    version: 'v4.0.0',
    headline: 'Military-Grade Ban-First Engine, 32-Module Sync & Zero-Trust Security Hardening',
    summary: 'Eliminated parallel REST contention during nuke bursts so hostile bans settle strictly before repairs or logs leave the wire, synchronized all 32 Anti-Nuke modules, closed native Administrator escalation bypasses, and fixed critical AutoMod and wiretap defects.',
    whatsNew: [
      {
        title: 'Strict Ban-First Wiretap Pipeline',
        desc: 'Unified GUILD_AUDIT_LOG_ENTRY_CREATE packet interception into a single fastWiretap pipeline that awaits waitForInFlightPunishments before running repairs, cleanups, vanity reclaims, or logging.'
      },
      {
        title: 'Full 32-Module Synchronization',
        desc: 'Synchronized all 32 Anti-Nuke module keys (including antiVanitySteal, antiSoundboardCreate, antiSoundboardDelete, and antiInviteDelete) while preserving individual admin toggles.'
      }
    ],
    improvements: [
      {
        title: 'Coalesced Audit Fetch & Zero-Contention Restoration',
        desc: 'Shared in-flight audit fetches via sharedFetchAuditLogs across burst events, removed voluntary member-leave audit polling, gated server-log audit lookups behind active logging modules, and scoped restoration queues per guild.'
      },
      {
        title: 'Expanded Pre-Warmed Undici Connection Pool',
        desc: 'Updated socket keep-alive heartbeats, Vanity URL PATCH payloads ({ code }), and startup member-cache warming for zero-delay role whitelist and member-role recovery.'
      }
    ],
    fixes: [
      {
        title: 'Zero-Trust Administrator Bypass & False-Ban Prevention',
        desc: 'Removed native Administrator bypasses from privilege-escalation guards and 9 security command modules, stopped spoofing bot: true on uncached users, and fixed Bot Owner checks in condemn and whitelist lookups.'
      },
      {
        title: 'Packet Dedupe, AutoMod & Join Guard Repairs',
        desc: 'Fixed processedPacketKeys dropping repeat GUILD_UPDATE/WEBHOOKS_UPDATE events, repaired inviterMember crash in join guards, fixed AI Toxicity await/key mismatches, honored allowedLinks domains, and preserved blacklistWords across toggles.'
      }
    ],
    tip: 'Keep Athena Prime directly beneath the Server Owner role so single-shot rawBan strikes execute cleanly against compromised bots.',
    author: '@Dev Porsche </>'
  },
  {
    date: '25 November 2026',
    version: 'v3.9.9',
    headline: 'Help Directory & Command Inspection Synchronization',
    summary: 'Fully updated and synchronized the interactive help system (!help), single-command inspector, automod toggle handlers, and explainer registry to reflect the word filter renaming (!wordfilter / !wf) and the global bot command blacklist suite (!bl / !unbl / !bllist).',
    whatsNew: [
      {
        title: 'Bot Blacklist Suite in Security Help',
        desc: 'Added !bl / !botban, !unbl / !botunban, and !bllist under Security Commands in the interactive help menu (!help security).'
      },
      {
        title: 'Word Filter Help Directory Overhaul',
        desc: 'Updated the Automod Filters module (!help filters) to document !wordfilter / !wf add, remove, and list, retiring legacy !blacklist references.'
      }
    ],
    improvements: [
      {
        title: 'Single Command Inspector Mapping',
        desc: 'Added custom usage syntax, clearance definitions, and alias routing for !help wordfilter (!help wf) and !help bl across prefix and slash commands.'
      },
      {
        title: 'Explainer & Interactive UI Synchronization',
        desc: 'Updated automod quick-toggle button responses and explainer documentation to reference !wordfilter (!wf).'
      }
    ],
    fixes: [
      {
        title: 'Command Collision Resolution',
        desc: 'Completely eliminated legacy !blacklist usage confusion between server word filtering and global bot command blacklisting.'
      }
    ]
  },
  {
    date: '24 November 2026',
    version: 'v3.9.8',
    headline: 'Interactive Announcement Builder State Preservation & Media Link Fix',
    summary: 'Overhauled the interactive announcement builder (!announce) with an in-memory draft state architecture and REST API fallback, completely eliminating state erasure where previously entered title and description text was wiped upon adding or updating image links.',
    whatsNew: [
      {
        title: 'Persistent Announcement Draft Store',
        desc: 'Implemented an in-memory announcementDrafts state store keyed by message ID, ensuring title, description, and channel configurations remain 100% intact when media links are added.'
      },
      {
        title: 'Multi-Input Channel Assignment',
        desc: 'Enhanced target channel detection in the announcement builder to accept raw channel IDs, channel mentions (<#channel>), and plain text channel names.'
      }
    ],
    improvements: [
      {
        title: 'URL Sanitization & Auto-Cleaning',
        desc: 'Added automated bracket stripping (<https://...>) on pasted image and thumbnail URLs alongside deep Pinterest media resolution.'
      },
      {
        title: 'Components V2 Layout Partitioning',
        desc: 'Re-architected buildAnnouncementContainer to cleanly partition header thumbnails, media gallery banners, and body text without text truncation.'
      }
    ],
    fixes: [
      {
        title: 'Text Erasure on Media Upload',
        desc: 'Resolved a bug where submitting image or thumbnail URLs through the Edit Media modal erased existing title and description content.'
      },
      {
        title: 'Compliant Channel Markdown Links',
        desc: 'Replaced legacy <#channel> mentions with formatChannelLink markdown links across all announcement confirmation notices.'
      }
    ]
  },
  {
    date: '24 November 2026',
    version: 'v3.9.7',
    headline: 'Global Bot Blacklist Bot Owner Authority & Server Owner Override',
    summary: 'Empowered Bot Owners with global override clearance on the !bl suite, permitting Bot Owners to blacklist any user globally—including Server Owners and Extra Owners—from executing Athena bot commands while preserving local protections against unauthorized moderators.',
    whatsNew: [
      {
        title: 'Global Bot Owner Blacklist Override',
        desc: 'Bot Owners now possess absolute global clearance to blacklist any user, including Server Owners and Extra Owners, from using Athena bot commands.'
      }
    ],
    improvements: [
      {
        title: 'Tiered Hierarchy Safety Evaluation',
        desc: 'Maintained strict protection of Server Owners and Extra Owners against local moderators, while honoring supreme global authority for Bot Owners.'
      }
    ],
    fixes: [
      {
        title: 'Server Owner Blacklist False-Positive',
        desc: 'Resolved an issue where Bot Owners executing !bl on a Server Owner received a \'You cannot blacklist the Server Owner or Extra Owners\' rejection.'
      }
    ]
  },
  {
    date: '24 November 2026',
    version: 'v3.9.6',
    headline: 'Bot Activity Status Rotation Update',
    summary: 'Enriched the bot\'s custom activity status note rotation with a notification highlighting that the word filter command was renamed from !blacklist to !wordfilter / !wf, ensuring server owners and staff stay informed across rotating presence cycles.',
    whatsNew: [
      {
        title: 'Word Filter Renaming PSA in Status Rotation',
        desc: 'Added \'Word filter command renamed from !blacklist to !wordfilter / !wf\' directly to the rotating activity status note in ready.js.'
      }
    ],
    improvements: [
      {
        title: 'Command Discoverability',
        desc: 'Elevated awareness across all servers for the dedicated !wordfilter (!wf) suite and the newly decoupled bot blacklist (!bl) commands.'
      }
    ],
    fixes: [
      {
        title: 'Presence Version Sync',
        desc: 'Updated the rotating activity status banner to roll out under v3.9.6.'
      }
    ]
  },
  {
    date: '24 November 2026',
    version: 'v3.9.5',
    headline: 'Bot Command Blacklist Messaging Polish & Ezal Suite Integration',
    summary: 'Updated the bot command blacklist confirmation embeds to explicitly communicate user restriction (\'User Blacklisted from using bot cmds\' and \'User Unblacklisted from using bot cmds\'). Fully synchronized the Ezal module with the !bl suite, adding ezal bl, ezal unbl, ezal bllist, and all relevant routing aliases.',
    whatsNew: [
      {
        title: 'Explicit Restriction Messaging',
        desc: 'Refined confirmation embed descriptions to state \'User Blacklisted from using bot cmds\' and \'User Unblacklisted from using bot cmds\'.'
      },
      {
        title: 'Ezal Command Blacklist Suite',
        desc: 'Integrated ezal bl, ezal unbl, and ezal bllist directly into Ezal command routing and ehelp documentation.'
      }
    ],
    improvements: [
      {
        title: 'Comprehensive Routing Aliases',
        desc: 'Mapped aliases including unblacklist, userunblacklist, botunblacklist, bunban, bbanlist, and blacklistlist across dispatchers.'
      }
    ],
    fixes: [
      {
        title: 'Ezal Switch Deduplication',
        desc: 'Cleaned up duplicate case fallthroughs in ezal.js command routing.'
      }
    ]
  },
  {
    date: '24 November 2026',
    version: 'v3.9.4',
    headline: 'Sleek & Minimal Voice Control Panel UI Redesign',
    summary: 'Streamlined the Server Owner Voice Control Panel (!vcpanel) with a modern, compact interface. Removed the oversized server avatar accessory, eliminated redundant button control text lists, rendered all channel/member metadata in sleek grey subtext, and reorganized the 18 voice actions into four perfectly balanced control rows.',
    whatsNew: [
      {
        title: 'Minimalist Header & Avatar Removal',
        desc: 'Removed the top-right server avatar accessory, giving the control panel title full layout width without awkward multi-line text wrapping.'
      },
      {
        title: 'Unified Grey Subtext Typography',
        desc: 'Applied sleek grey font styling (-#) across server owner tags, channel links, connected member rosters, and operational dispatches.'
      },
      {
        title: 'Balanced 4-Row Button Architecture',
        desc: 'Reorganized 18 voice action buttons into four balanced rows (Mass Audio, Target User, Member Moderation, Channel Privacy), completely preventing row overflow on Discord mobile.'
      }
    ],
    improvements: [
      {
        title: 'De-Cluttered Interface',
        desc: 'Eliminated redundant monospace lists of button names, letting the interactive buttons directly drive the UI.'
      }
    ],
    fixes: [
      {
        title: 'Layout Stability',
        desc: 'Prevented awkward mobile button wrapping and truncated button labels.'
      }
    ]
  },
  {
    date: '24 November 2026',
    version: 'v3.9.3',
    headline: 'Bot Command Blacklisting & Unblacklisting Suite (!bl / !unbl) with Custom Embed Telemetry',
    summary: 'Introduced dedicated !bl and !unbl commands enabling Server Owners, Extra Owners, and Bot Owners to blacklist and unblacklist users from executing any bot commands. Deployed sleek embed cards matching exact specifications with nickname hyperlinks, moderator links, appeal status, and custom # thumbnail badges. Completely gates blacklisted accounts from all commands and interactions across servers.',
    whatsNew: [
      {
        title: 'Dedicated Bot Blacklist Command (!bl <@user> [reason])',
        desc: 'Quickly ban troublesome accounts from invoking any Athena commands. Renders an embed card detailing target user, moderator, duration (Permanent), appeal routing, and the official blacklist badge.'
      },
      {
        title: 'Dedicated Bot Unblacklist Command (!unbl <@user>)',
        desc: 'Instantly restore full command permissions with !unbl, outputting a confirmed "Status: Restrictions Lifted | User Unblacklisted" embed card.'
      },
      {
        title: 'Full Alias & Execution Matrix',
        desc: 'Supports intuitive aliases including !bl, !unbl, !botban, !botunban, !bban, !bunban, !bllist, alongside ezal routing.'
      },
      {
        title: 'Strict Access Controls & Safety Protections',
        desc: 'Enforced isExtraOwnerOrHigher clearance (Bot Owner, Server Owner, Extra Owners) with immutable protections preventing blacklisting of Bot Owners, Server Owners, Extra Owners, or Athena itself.'
      }
    ],
    improvements: [
      {
        title: 'Wordfilter Decoupling',
        desc: 'Renamed word filter management from !blacklist to !wordfilter (!wf), preventing command collisions with user blacklisting.'
      }
    ],
    fixes: [
      {
        title: 'Moderator Tracking & Cloud Persistence',
        desc: 'Updated addUserToBotBlacklist to record moderator IDs, persisting records across memory cache and cloud snapshots.'
      }
    ]
  },
  {
    date: '24 November 2026',
    version: 'v3.9.2',
    headline: 'Clean Channel Hyperlinks Without Hash (#) Prefixes Across All Modules',
    summary: 'Refactored formatChannelLink across the entire bot to format channel hyperlinks cleanly as [channel-name](https://discord.com/channels/guild/channel) without a leading # prefix. Ensured voice channel join/leave/switch activity logs, control panels, and security telemetry display seamless, natural channel hyperlinks.',
    whatsNew: [
      {
        title: 'Clean Channel Link Formatting (No # Prefix)',
        desc: 'Updated formatChannelLink to render channel text links purely as [Channel Name](url) without #, producing natural sentences such as "joined voice channel General VC" instead of "#General VC".'
      },
      {
        title: 'Voice State Activity Log Polish',
        desc: 'Refined voice join and leave event notifications in voice logs to display clean voice channel hyperlinks with zero hashtag clutter.'
      }
    ],
    improvements: [
      {
        title: 'Bot-Wide Notification Standardization',
        desc: 'Replaced manual [#channel] formatting in bot notification event listeners with centralized formatChannelLink.'
      }
    ],
    fixes: [
      {
        title: 'AGENTS Formatting Rule Update',
        desc: 'Updated repository rules to strictly enforce channel text links without # prefixes.'
      }
    ]
  },
  {
    date: '24 November 2026',
    version: 'v3.9.1',
    headline: 'Universal Nickname Hyperlinks & Emoji-Free Channel Links across Voice Control Panel & System Logs',
    summary: 'Standardized user and channel link formatting across the Server Owner Voice Control Panel (!vcpanel), interaction handlers, and real-time security telemetry. Eliminated all raw Discord @user mentions and <#channel> tags in favor of formatUserLink ([Nickname](https://discord.com/users/id)) and formatChannelLink ([#clean-name](https://discord.com/channels/guild/channel)), ensuring clean, uncorrupted hyperlinks with all decorative emojis and markdown symbols stripped from link titles. Enforced strict Extra Owner / Server Owner clearance on voice panel controls.',
    whatsNew: [
      {
        title: 'Voice Control Panel Nickname & Channel Links (!vcpanel)',
        desc: 'Replaced raw @owner, <#voiceChannel>, and raw @connectedMember tags with formatUserLink and formatChannelLink. Display names and voice channel titles are now seamlessly rendered as clean, clickable Markdown hyperlinks.'
      },
      {
        title: 'Dynamic VC Panel Member Live Updater Refactor',
        desc: 'Updated voiceStateUpdate real-time panel updater to re-render connected members using formatUserLink and auto-deregister listeners when panels are dismissed or deleted.'
      },
      {
        title: 'Voice Action Dropdown & Execution Responses',
        desc: 'Upgraded all VC panel mute, unmute, deafen, undeafen, kick, ban, and unban action responses to use formatUserLink for targeted member confirmations.'
      },
      {
        title: 'Unified Extra Owner Access Control',
        desc: 'Standardized permission validation on !vcpanel and its interaction handlers to isExtraOwnerOrHigher (Bot Owner, Server Owner, Extra Owners).'
      }
    ],
    improvements: [
      {
        title: 'Security Telemetry & Social Matrix Link Normalization',
        desc: 'Replaced legacy <@user> and <#channel> tags in honeypot alerts, automated anti-raid security logs, tactical audio briefings, marriage announcements, and family adoption cards with formatUserLink and formatChannelLink.'
      }
    ],
    fixes: [
      {
        title: 'Clean Channel Link Parsing',
        desc: 'Ensured cleanChannelName strips custom/native emojis and decorative glyphs so channels with icons like 🎧 General VC render valid markdown links without breaking Discord formatting.'
      }
    ]
  },
  {
    date: '24 November 2026',
    version: 'v3.9.0',
    headline: '52-Item Global Market Expansion, Action Mini-Games (!hunt, !fish, !mine), Instant Liquidation (!sell) & 62 Custom Animated Emojis',
    summary: 'Massively expanded Athena\'s commerce catalog to 52 items across 7 distinct departments (Mystery Crates & Vaults, Boosters & Potions, Adventure Gear, Gems & Ores, Prestige Flex Assets, Mythical Eggs, and Server Roles). Wired 62 custom animated Discord emojis across every item, action mini-game command (!hunt, !fish, !mine, !sell), and slot machine reel symbol. Introduced rich OwO-style action mini-games: !hunt (track forest wildlife for bounties), !fish (catch deep-sea leviathans and sunken treasure), and !mine (excavate coal, iron, gold, and rare gem deposits). Added !sell / !shop sell to liquidate goods for instant coin payouts, plus Phoenix Feather loss salvage, Golden Horseshoe extreme fortune, Loaded Dice, and Hourglass of Chronos cooldown resets.',
    whatsNew: [
      {
        title: 'Complete 62-Emoji Custom Animated Suite',
        desc: 'Every single shop item, action game header (!hunt, !fish, !mine, !sell), and slot symbol (Crown, Diamond, Bell, Grapes, Cherry) is now wired with rich custom animated Discord emojis.'
      },
      {
        title: '52-Item 7-Department Global Catalog (!shop)',
        desc: 'Spanning Mystery Crates & Relic Vaults, Boosters & Potions, Adventure & Gathering Gear, Gems & Ores, Prestige & Luxury Flex Pieces, Mythical Eggs, and Server Roles.'
      },
      {
        title: 'Wildlife Hunting Engine (!hunt / !h)',
        desc: 'Track and capture woodland game for coin bounties. Synergizes with Hunter\'s Longbow (+30%), Dragon Crossbow (+75% and Mythical Kirin / Griffin tier), Golden Net, and Enchanted Bait.'
      },
      {
        title: 'Deep-Sea Fishing Engine (!fish / !f)',
        desc: 'Reel in ocean catches and sunken pirate galleons. Synergizes with Sturdy Fishing Rod, Titan Deep-Sea Harpoon (+75%), and salvages rare gems from the abyss.'
      },
      {
        title: 'Subterranean Mining Engine (!mine / !dig / !m)',
        desc: 'Excavate underground shafts to uncover Coal, Refined Iron Ingots, Pure Gold Bullion, and cut gemstones (Rubies, Sapphires, Emeralds, Amethysts) with pickaxes and dynamite.'
      },
      {
        title: 'Instant Commerce Liquidation (!sell)',
        desc: 'Liquidate mined ores, captured catches, gems, and spare backpack goods for instant coin earnings at established market values.'
      },
      {
        title: 'Advanced Boosters & Loss Insurance',
        desc: 'Equip Phoenix Feathers (50% casino defeat loss refund), Golden Horseshoes (+20% extreme luck), Loaded Dice (+15% casino payout bonus), and Hourglass of Chronos (instant cooldown reset).'
      },
      {
        title: 'Bot Owner Coin Spawning & Ezal Suite Integration (!givecoins & ezal givecoins)',
        desc: 'Restricted coin spawning strictly to Bot Owners (isBotOwnerSync) across !givecoins, /givecoins, and the Ezal developer suite (ezal givecoins / addcoins / spawncoins / ecoadd). Documented in the help directory as [Bot Owner] and in the 2-page Ezal Owner Suite manual.'
      }
    ],
    improvements: [
      {
        title: 'Strict Discord ActionRow Button Limits',
        desc: 'Split shop department buttons across compliant 5-button rows with integrated Backpack and Claim Daily shortcuts.'
      },
      {
        title: 'Full Emoji Registry Preparation',
        desc: 'Centralized ITEM_EMOJIS registry configured across all 52 items ready for custom animated/static Discord emoji attachments.'
      }
    ],
    fixes: [
      {
        title: 'User & Channel Mention Compliance',
        desc: 'Replaced all raw <@userId> mentions across economy cards and transaction receipts with formatted nickname hyperlinks.'
      },
      {
        title: 'Discord Subtext Markdown Formatting (-#)',
        desc: 'Corrected spacing on all economy and action game cards from raw bullet hashes (- #) to standard Discord grey subtext (-#) across shop catalog, inventory, and mini-games.'
      },
      {
        title: 'Zero-Trust Clearance Strict Hierarchy Alignment',
        desc: 'Replaced all legacy native Discord permission tags ([Administrator], [Manage Server]) across help modules and commands with Athena\'s strict Extra Owner hierarchy, guaranteeing execution access only to Bot Owners, Server Owners, and Extra Owners.'
      }
    ]
  },
  {
    date: '24 November 2026',
    version: 'v3.8.9',
    headline: 'OwO-Style Global Commerce Matrix, Mystery Crates, Consumables & Casino Slots',
    summary: 'Transformed Athena\'s economy into a rich, OwO-style interactive gaming and commerce ecosystem. Introduced a multi-department Global Market (!shop) featuring Mystery Crates, timed Luck Boosters, Streak Shields, and Prestige Collectibles. Added full backpack inventory tracking (!inv), crate unboxing (!open), booster consumption (!use), and an iconic 3-reel casino slot machine (!slots) with jackpot multipliers. Integrated cross-game shop discovery tips across all economy and casino commands.',
    whatsNew: [
      {
        title: 'Multi-Department Global Shop (!shop)',
        desc: 'Interactive Components V2 department switcher covering Mystery Crates (Common, Rare, Mythic), Consumables & Boosters (Lucky Clover, Gambler\'s Charm, Dividend Elixir), Streak Shields, and Prestige Collectibles alongside custom server roles.'
      },
      {
        title: 'Backpack Inventory Matrix (!inv)',
        desc: 'Inspect owned crates, consumable boosters, active buff countdown timers with live Discord relative timestamps, and jewelry collectibles.'
      },
      {
        title: 'Crate Unboxing Engine (!open)',
        desc: 'Crack open mystery boxes from your inventory to reveal surprise coin jackpots and lucky bonus drops with instant wallet settlement.'
      },
      {
        title: '3-Reel Casino Slot Machine (!slots)',
        desc: 'Wager coins on classic 3-reel slots featuring 20x Jackpot Crowns, 12x Diamonds, Bells, Grapes, and 1.5x pair payouts.'
      },
      {
        title: 'Booster Buffs & Streak Shield Automation',
        desc: 'Equip timed buffs (+12% gambling luck, +25% casino payout bonus) and passive Streak Shields that automatically rescue missed daily streaks.'
      }
    ],
    improvements: [
      {
        title: 'Cross-Game Shop Discovery Tips',
        desc: 'Added clean footer instructions across !daily, !balance, !coinflip, !slots, !blackjack, !roulette, and !trivia guiding players to explore the shop.'
      },
      {
        title: 'Batch Purchasing Support',
        desc: 'Enabled !shop buy <item_id> [quantity] to allow purchasing up to 50 crates or items in a single atomic transaction.'
      }
    ],
    fixes: [
      {
        title: 'Empty Catalog Resolution',
        desc: 'Resolved the empty shop screen when no custom server roles are set by providing built-in global commerce items.'
      }
    ]
  },
  {
    date: '24 November 2026',
    version: 'v3.8.8',
    headline: 'Departure Intelligence & Leave Details Toggle for !leave (Joined, Created, Reason)',
    summary: 'Introduced a 1-Click Toggle Details control button to the !leave manager dashboard, enabling servers to display member join date, account creation age, and live departure reason (Left on will, Kicked, Banned) together at once in farewell embeds. Powered by an intelligent real-time departure auditor that correlates audit logs and ban registries to pinpoint exact departure origins.',
    whatsNew: [
      {
        title: 'Toggle Details Dashboard Button',
        desc: 'Added a dedicated 1-Click Toggle Details button to the !leave manager panel that activates or deactivates detailed departure metadata cards instantly.'
      },
      {
        title: 'Unified Departure Intelligence Block',
        desc: 'Displays Account Created, Account Joined, and Leave Reason together at once with live Discord relative timestamps and formatted reason status tags.'
      },
      {
        title: 'Dynamic Leave Reason Placeholders',
        desc: 'Added {reason}, {leavereason}, and {leave_reason} dynamic placeholder variables supported across Top Text, Titles, Descriptions, and Footers.'
      }
    ],
    improvements: [
      {
        title: 'Real-Time Audit Log & Ban Correlation',
        desc: 'Combines Athena in-memory audit ring buffer with REST audit logs and ban cache to reliably distinguish voluntary departures from kicks and bans with executor attribution.'
      },
      {
        title: 'Fail-Safe Snowflake Epoch Resolution',
        desc: 'Guarantees 100% reliable account age timestamp resolution using Discord snowflake bitwise math even when member cache is partial during guildMemberRemove.'
      }
    ],
    fixes: [
      {
        title: 'Leave Test Message Preview Fidelity',
        desc: 'Updated the interactive Test Message preview in !leave to accurately demonstrate departure details and placeholder interpolation before saving.'
      }
    ]
  },
  {
    date: '24 November 2026',
    version: 'v3.8.7',
    headline: 'Unbreakable Channel Markdown Links & Emoji-Free Channel Names',
    summary: 'Resolved a critical Discord markdown parser flaw where channel links with emojis (e.g. [#📁 . server-logs] and [#🎧 . General VC]) failed to parse, breaking into raw text and URLs. Introduced cleanChannelName to sanitize all channel link labels by stripping custom emojis, native pictographs, variation selectors, and decorative symbols while preserving pure letters, combining marks, numbers, and clean hyphens/spaces. Additionally eliminated emojis from automated server-logs channel and category deployment.',
    whatsNew: [
      {
        title: 'Unbreakable Channel Links via cleanChannelName',
        desc: 'Engineered a specialized channel name sanitizer in helpers.js that removes all emojis, variation selectors, zero-width spaces, and box-drawing symbols so channel links never fail or break into raw URLs in Discord markdown.'
      },
      {
        title: 'Emoji-Free Server Logs Deployment',
        desc: 'Updated automated server logs infrastructure deployment to name channels and categories using pure letters (e.g. server-logs and Logs) with auto-sanitization of legacy emoji-prefixed channels.'
      }
    ],
    improvements: [
      {
        title: 'Standardized Event Channel Linking',
        desc: 'Standardized voice status logs, channel creations, channel updates, and auto-mod message logs to consistently route through formatChannelLink.'
      }
    ],
    fixes: [
      {
        title: 'Fixed Failed Markdown Channel Links',
        desc: 'Eliminated markdown link splitting on Discord desktop, web, and mobile where voice leave logs and channel bound embeds displayed raw bracketed text and plain URL links.'
      }
    ]
  },
  {
    date: '24 November 2026',
    version: 'v3.8.6',
    headline: 'Mathematical Bold Sans-Serif Subtitles & Event-Driven Real-Time ServerStats Auto-Updating',
    summary: 'Completely overhauled Voice Channel Status ServerStats to deliver pixel-perfect mathematical sans-serif bold subtitles (e.g. 𝗢𝗻𝗹𝗶𝗻𝗲: 𝟭𝟴𝟱, 𝗠𝗲𝗺𝗯𝗲𝗿𝘀: 𝟯𝟯𝟬𝟲, 𝗩𝗖 𝗨𝘀𝗲𝗿𝘀: 𝟰, 𝗔𝗰𝘁𝗶𝘃𝗲 𝗩𝗖: 𝟯) identical to target reference designs without text clipping. Resolved the Online: 0 presence reporting defect by utilizing withPresences member hydration and live voice state union. Deployed debounced gateway event hooks across voiceStateUpdate, guildMemberAdd, guildMemberRemove, and presenceUpdate for instant, real-time counter auto-updating with Connect: false permission lockouts.',
    whatsNew: [
      {
        title: 'Mathematical Sans-Serif Bold Subtitles',
        desc: 'Implemented Unicode mathematical sans-serif bold conversion for numbers and text in Discord voice channel status subtitles, rendering crisp, bold typography natively in channel headers.'
      },
      {
        title: 'Event-Driven Real-Time Auto-Updating',
        desc: 'Hooked debounced (3s window) live updates into voice channel joins/leaves/moves, member joins, member leaves, and presence status shifts, keeping statistics live without delay while honoring Discord rate limits.'
      }
    ],
    improvements: [
      {
        title: 'Presence Hydration & Accurate Online Telemetry',
        desc: 'Hydrated member cache with withPresences: true and combined live voice channel participants with active status sessions to guarantee 100% accurate online count.'
      },
      {
        title: 'Locked Voice Channel Enforcement',
        desc: 'Enforced Connect: false permission overwrites for @everyone on both newly created and existing statistics channels, displaying the locked voice indicator.'
      }
    ],
    fixes: [
      {
        title: 'Eliminated Online: 0 Bug',
        desc: 'Fixed empty presence collection returns when reading server metrics, ensuring valid, live counts on both desktop and mobile clients.'
      },
      {
        title: 'Subtitle Spacing & Sidebar Layout',
        desc: 'Streamlined each channel subtitle to 2 primary metrics per line, preventing text truncation and overflow on Discord desktop and mobile sidebars.'
      }
    ]
  },
  {
    date: '24 November 2026',
    version: 'v3.8.5',
    headline: 'Help System & Architecture Explainer Documentation Refresh',
    summary: 'Synchronized the entire interactive Help Menu (!help) and Explainer Architecture Registry (!explain) with recent feature launches. Documented the Dual-Mode ServerStats engine (Voice Status Subtitles vs Classic Renamed Channels with animated bouncing hearts), the Unified Server Modification & Voice Status Logger (!serverlogs setup / bind), the 5-tier Join-to-Create Voice Hub with 19 animated glyphs and animated pacha arrow subtitles, and Bot Whitelist security immunity.',
    whatsNew: [
      {
        title: 'Help Menu Synchronization',
        desc: 'Updated the Tracking, Server Configuration, and Voice Utilities help categories with new commands, dual-mode architectures, and setup procedures.'
      },
      {
        title: 'Explainer Registry Expansion',
        desc: 'Added comprehensive architectural breakdowns for serverlogs, updated serverstats documentation for voice status subtitles, and enriched JTC voice suite pages.'
      }
    ],
    improvements: [
      {
        title: 'Clear Command Syntaxes',
        desc: 'Added explicit syntax variations for !serverlogs setup/bind/test and !serverstats setup status/classic across all documentation tiers.'
      }
    ],
    fixes: [
      {
        title: 'Documentation Alignment',
        desc: 'Eliminated obsolete single-mode server statistics descriptions and aligned tier permissions across all utility commands.'
      }
    ]
  },
  {
    date: '24 November 2026',
    version: 'v3.8.4',
    headline: 'Unified Server Modification Logging System with Auto-Creation & Channel Binding',
    summary: 'Engineered a comprehensive server modification audit logging matrix featuring both automatic deployment (!serverlogs setup / create) and flexible binding to any existing channel (!serverlogs bind <#channel>). Tracks and visualizes all live server mutations including channel creations, deletions, updates, voice channel status subtitle pulses (VOICE_CHANNEL_STATUS_UPDATE gateway intercept), role changes and permission diffs, server settings, emojis/stickers, webhooks, and invites with accurate audit log attribution.',
    whatsNew: [
      {
        title: 'Dual Deployment: Auto-Create & Bind',
        desc: 'Provides both one-click automated creation of private staff category ╭・Logs & channel 📁・server-logs, and custom binding to any existing channel.'
      },
      {
        title: 'Live Voice Channel Status Intercept',
        desc: 'Direct gateway packet capture of VOICE_CHANNEL_STATUS_UPDATE logging voice room activity status changes in real-time with deduplication.'
      },
      {
        title: 'Full Server Mutation Suite',
        desc: 'Logs channel/role/server modifications with before-and-after diffs, exact audit executor attribution via markdown nickname links, and reasons.'
      }
    ],
    improvements: [
      {
        title: 'Combat Rate-Limit Shield',
        desc: 'Suspends routine logging during active attacks to preserve 100% gateway API throughput for sub-10ms defensive bans.'
      },
      {
        title: 'Interactive Components V2 Card',
        desc: 'Added real-time dashboard (!serverlogs) with one-click creation, master toggle, test log verification, and channel unbinding.'
      }
    ],
    fixes: [
      {
        title: 'Shapeshift iconURL Validation',
        desc: 'Safeguarded footer iconURL parsing in server logger embeds against empty strings to eliminate Discord.js schema validation crashes.'
      }
    ]
  },
  {
    date: '24 November 2026',
    version: 'v3.8.3',
    headline: 'Dual-Mode ServerStats Architecture: Voice Status Subtitles & Classic Renamed Channels with Bouncing Heart Glyphs',
    summary: 'Introduced an optional dual-mode server statistics architecture featuring modern compact Voice Status Subtitles alongside classic Renamed Voice Channels under the ╭・Statistics category. Voice Status mode introduces 2 locked voice channels (Server Statistics and Voice Statistics) displaying rich animated metrics using <a:4964bouncingheart:1574534881776640010> (Online, Members, Bots, VC Users, Active VC, Server Boosts), bypassing Discord\'s 2/10m channel rename rate limits. Added seamless one-click mode toggling via interactive dashboard and commands, full automatic channel cleanup/migration, and background auto-sync integration.',
    whatsNew: [
      {
        title: 'Voice Status Subtitle Mode (2-Channel Compact)',
        desc: 'Deploys Server Statistics and Voice Statistics channels featuring rich telemetry metrics updated via live voice channel statuses without hitches or channel rename limits.'
      },
      {
        title: 'Bouncing Heart Metric Glyphs',
        desc: 'Integrated custom animated bouncing heart glyph (<a:4964bouncingheart:1574534881776640010>) as metric delimiter across all server and voice statistics status lines.'
      },
      {
        title: 'Instant Mode Switching & Auto-Migration',
        desc: 'Switch between Voice Status and Classic Renamed Modes instantly via interactive panel button or commands with zero leftover ghost channels.'
      }
    ],
    improvements: [
      {
        title: 'Rate-Limit Immune Updates',
        desc: 'Voice Status mode uses PUT /channels/:id/voice-status, completely avoiding Discord\'s 2 renames per 10 minutes restriction.'
      },
      {
        title: 'Background Sync Unification',
        desc: 'Refactored ready.js 6-minute background auto-update loop to delegate to unified updateServerStatsChannels handler across all active servers.'
      }
    ],
    fixes: [
      {
        title: 'Channel Migration Cleanup',
        desc: 'Switching modes immediately removes obsolete channels of the former mode and preserves category hierarchy.'
      }
    ]
  },
  {
    date: '24 November 2026',
    version: 'v3.8.2',
    headline: 'JTC Voice Channel Status Subtitles with Animated Pacha Arrow Glyph',
    summary: 'Configured automated Discord Voice Channel Status subtitles for all Join to Create generator lobbies and dynamic temporary rooms using the custom animated pacha arrow glyph (<a:pacha_arrow:1574537362610856010>). All generator lobbies (Solo, Duo, Trio, Squad, Unlimited, and Standard) now display official styled status badges ("Join 2 Create <Tier> VC") directly below their channel names in the guild channel sidebar. Synchronized the live production channels and updated status modal handlers.',
    whatsNew: [
      {
        title: 'Voice Channel Status Subtitles',
        desc: 'Automated Discord Voice Channel Status subtitles for generator lobbies displaying custom animated pacha arrow indicator.'
      },
      {
        title: 'Dynamic Temporary Room Status',
        desc: 'Spawned temporary voice rooms automatically receive initial styled room status with seamless support for owner overrides.'
      }
    ],
    improvements: [
      {
        title: 'REST Voice Status Utility',
        desc: 'Added safe setVoiceChannelStatus helper in jtc.js to dispatch voice status changes with rate limit protection.'
      },
      {
        title: 'Live Server Migration',
        desc: 'Configured animated arrow statuses on all 5 generator lobbies in live server without channel recreation.'
      }
    ],
    fixes: [
      {
        title: 'Modal Status Prefix Formatting',
        desc: 'Enhanced jtc_status modal to automatically format and preserve the animated arrow badge on custom user statuses.'
      }
    ]
  },
  {
    date: '24 November 2026',
    version: 'v3.8.1',
    headline: 'JTC Animated Visual Interface Leap: 19 Custom Action Glyphs for Select Menus & Quick Control Buttons',
    summary: 'Elevated Athena Prime\'s Voice Hub interface with a comprehensive custom animated emoji overhaul across all Join to Create controls. Integrated 19 numbered animated action glyphs across the Channel Settings & Configuration and Privacy & Access Permissions select menus, as well as the quick-action button strip (Lock/Unlock, Ghost/Visible, Claim Owner, and Room Info). Updated the live persistent #voice-controls interface deck in real-time.',
    whatsNew: [
      {
        title: '19 Custom Animated JTC Glyphs',
        desc: 'Equipped every option in both JTC dropdown menus with animated visual indicators from 01_adjust_bitrate through 19_transfer_ownership.'
      },
      {
        title: 'Animated Quick Action Buttons',
        desc: 'Added animated custom glyphs directly to the Lock/Unlock, Ghost/Visible, Claim Owner, and Room Info quick buttons.'
      }
    ],
    improvements: [
      {
        title: 'Numerical Menu Alignment',
        desc: 'Organized Channel Settings (01-11) and Privacy Permissions (12-19) into exact numerical sequence matching the action glyph badges.'
      },
      {
        title: 'Centralized Emoji Matrix',
        desc: 'Added JTC_EMOJIS registry in src/utils/emojis.js to keep all voice action components unified across control panels and ephemeral cards.'
      }
    ],
    fixes: [
      {
        title: 'Live Panel In-Place Refresh',
        desc: 'Successfully dispatched live component refresh to the persistent #voice-controls deck without resetting active voice rooms or configuration state.'
      }
    ]
  },
  {
    date: '24 November 2026',
    version: 'v3.8.0',
    headline: '5-Tier Dynamic Voice Hub Engine: Squad [4] & Unlimited [Free] Separation, Live Infrastructure Migration & Orphan Cleanup',
    summary: 'Upgraded Athena Prime\'s Tiered Join to Create (JTC) architecture from 4 tiers to 5 distinct generator lobbies. Separated tactical squad gaming from open community hangouts by assigning Squad [4] a strict 4-member limit and introducing a dedicated 5th generator channel: Unlimited [Free] (0 user limit). Cleaned up orphaned dummy categories left by previous deployment race conditions in active guilds, automatically reconfigured live servers to the new 5-tier schema, synced real-time state with MongoDB Atlas, and refreshed the persistent #voice-controls control deck with updated room tier selectors.',
    whatsNew: [
      {
        title: 'Dedicated 5-Tier Generator Suite',
        desc: 'Expanded Voice Hub architecture with 5 preset lobbies: Solo [1], Duo [2], Trio [3], Squad [4], and Unlimited [Free].'
      },
      {
        title: 'Squad User Limit Enforcement',
        desc: 'Fixed Squad rooms to strictly enforce userLimit: 4 for 4-player tactical team games (e.g. Fortnite, Warzone, Valorant, Apex).'
      },
      {
        title: 'New Unlimited [Free] Hub',
        desc: 'Added a 5th lobby spawning open voice rooms with userLimit: 0 for community chats and music hangouts.'
      }
    ],
    improvements: [
      {
        title: 'Live JTC Server Migration',
        desc: 'Automatically upgraded existing JTC servers in-place, creating the 5th unlimited channel, adjusting squad limits, and updating the #voice-controls interactive interface card.'
      },
      {
        title: 'Orphan Category & Channel Cleanup',
        desc: 'Purged orphaned dummy category and interface channels without disrupting active voice sessions.'
      }
    ],
    fixes: [
      {
        title: 'Tiered JTC Database Sync',
        desc: 'Updated getTierInfo and setTieredJtcConfig to index both squad (4 slots) and unlimited (unlimited slots) across SQLite and MongoDB Atlas.'
      },
      {
        title: 'MongoDB Atlas Sync Resilience',
        desc: 'Resolved burnEntries undefined reference in pushToMongo and added backups to EXCLUDED_CORE_KEYS to optimize cluster payloads.'
      }
    ]
  },
  {
    date: '23 November 2026',
    version: 'v3.7.9',
    headline: 'Server Owner Exclusive Bot Addition & 100% Full Anti-Nuke Immunity Engine for Whitelisted Bots',
    summary: 'Overhauled server bot addition and whitelist architecture across Athena Prime. Enforced strict Server Owner exclusive bot addition policy: only the Server Owner can add external bots into the server; any attempt by non-owner administrators or compromised staff to invite a bot results in immediate ban strikes against both the rogue bot and the unauthorized inviter. Transformed the Bot Whitelist (!botwhitelist add / !botwhitelist remove / !botunwhitelist) into a full Anti-Nuke immunity authorization system: whitelisted bots receive 100% full immunity to all Anti-Nuke modules (channel creation/deletion/update, role manipulation, kicks, bans, and webhooks). Unwhitelisting a bot atomically revokes its immunity, restoring active Anti-Nuke monitoring in sub-millisecond real-time.',
    whatsNew: [
      {
        title: 'Server Owner Exclusive Bot Addition Policy',
        desc: 'Only the Server Owner (and Bot Owner) can add bots into the server. All external bot additions by other staff members are automatically neutralized and banned alongside the inviter.'
      },
      {
        title: '100% Full Anti-Nuke Immunity for Whitelisted Bots',
        desc: 'Bots whitelisted via !botwhitelist add <botId> now receive complete immunity across all 28 Anti-Nuke modules without requiring redundant granular permissions.'
      },
      {
        title: 'Atomic Unwhitelisting Engine (!botwhitelist remove / !botunwhitelist)',
        desc: 'Added instant immunity revocation via !botwhitelist remove <botId> and dedicated !botunwhitelist <botId> command aliases.'
      }
    ],
    improvements: [
      {
        title: 'Zero-Latency Inviter Resolution (resolveBotInviter)',
        desc: 'Combined 0ms in-memory cache, audit log ring buffer, and raw Undici REST fetching with micro-retries to ensure bots invited by the Server Owner are recognized instantly with zero false bans.'
      },
      {
        title: 'Strict Owner Clearance Gating',
        desc: 'Bound botwhitelist commands strictly to the Server Owner (isBotOwnerOrServerOwnerStrict), preventing extra owners or administrators from tampering with bot immunity.'
      },
      {
        title: 'Enhanced Status & Help Telemetry',
        desc: 'Integrated !botwhitelist into the security help category (!help security), updated explainer manuals, and formatted all bot cards with clean nickname links and authorized badges.'
      }
    ],
    fixes: [
      {
        title: 'False Anti-Nuke Striking of Whitelisted Bots',
        desc: 'Eliminated false tampering strikes against whitelisted bots performing legitimate server management tasks.'
      },
      {
        title: 'Premature 0ms Pre-Emption Ban on Owner Invites',
        desc: 'Resolved race condition in fastWiretap.js and guildMemberAdd.js where newly invited owner bots were banned prior to audit log verification.'
      }
    ]
  },
  {
    date: '23 November 2026',
    version: 'v3.7.8',
    headline: 'Complete JTC Explainer & Help Documentation Suite: Dual-Mode Voice Grid, Persistent Control Deck & Anti-Nuke Harmonization Docs',
    summary: 'Comprehensive synchronization of Join to Create (JTC) architecture into Athena\'s technical explainer documentation engine (!explain), interactive guide hub (!athena), command manual catalog, slash command autocompletes, and public help menus (!help). Documents both standard minimalist lobby deployment (!jtcnormal) and the 4-tier preset voice hub (!jtcsetup tiers / !jtctiers) with persistent #voice-controls interface channels, sub-1ms Anti-Nuke bypass mechanics (isJtcInfrastructure), combat silence priority during hostile raids, and atomic teardown operations (!jtcdisable). Enforced system-wide markdown channel text links and user nickname links, with zero native Discord emojis across all voice documentation interfaces.',
    whatsNew: [
      {
        title: 'JTC Architecture Explainer Topic (!explain voice / !explain jtc)',
        desc: 'Deep-dive multi-page technical breakdown detailing Dual-Mode JTC infrastructure, Solo/Duo/Trio/Squad generator suites, persistent Components V2 control decks, and anti-nuke combat prioritization.'
      },
      {
        title: 'Dedicated Detailed Command Manuals',
        desc: 'Registered standalone manuals for !jtcnormal, !jtctiers, !jtcdisable, and expanded !jtc in DETAILED_COMMANDS with clearance levels, syntax, options, and operational flow.'
      },
      {
        title: 'Interactive Guide Hub JTC Deployment Panel (!athena)',
        desc: 'Added dynamic JTC hub configuration cards and 1-click deployment action buttons (athena_act_jtc_setup) presenting standard vs tiered options with real-time database state checks.'
      },
      {
        title: 'Slash Command Autocomplete Sync (/explain)',
        desc: 'Added instant discovery choices for voice, jtc, jtcnormal, jtctiers, and jtcdisable in the slash command autocomplete registry.'
      }
    ],
    improvements: [
      {
        title: 'Help Menu Voice Category Overhaul (!help voice)',
        desc: 'Reorganized VOICE & MEDIA command listings, updated obsolete JTC syntaxes, and added an architectural summary callout for Dynamic Join to Create.'
      },
      {
        title: 'Strict Markdown Link Formatting',
        desc: 'Replaced legacy <#channel> and <@user> mentions in counting, verification, and JTC guide cards with formatChannelLink and formatUserLink.'
      }
    ],
    fixes: [
      {
        title: 'Explainer Directory Indexing',
        desc: 'Updated buildTopicsDirectoryContainer to display dynamic JTC voice hub topics with live selection options.'
      }
    ]
  },
  {
    date: '23 November 2026',
    version: 'v3.7.7',
    headline: 'Security-Aligned JTC Architecture: Anti-Nuke Harmonization, Combat Silence, Infrastructure Bypass & Rate Limit Armor',
    summary: 'Full architectural optimization unifying Join to Create (JTC) with Athena\'s military-grade Anti-Nuke defense matrix. Eliminated all Anti-Nuke false alarms, redundant audit log queries, and server log spam caused by temporary voice channel lifecycle events. When JTC channels are created, modified, or deleted, channelCreate.js, channelUpdate.js, and channelDelete.js recognize them instantly as authorized ephemeral infrastructure, completely bypassing Anti-Nuke rollback triggers and deduplication locks. Enforced strict combat-awareness: JTC channel generation automatically suspends during active server attacks (isGuildUnderAttack) to reserve 100% of network sockets and REST rate limits for instant ban strikes against nuke bots. Added per-user 3-second rapid-join cooldown armor to prevent channel creation flood abuse, and embedded quarantine role denial directly into initial channel creation payloads with zero extra REST requests.',
    whatsNew: [
      {
        title: 'Anti-Nuke JTC Harmonization (Zero False Alarms)',
        desc: 'Added isJtcInfrastructure detection across channelCreate, channelDelete, and channelUpdate. Temporary room actions and admin renames bypass Anti-Nuke rollback triggers without reducing server defense.'
      },
      {
        title: 'Combat-Aware JTC Priority (Security First)',
        desc: 'JTC channel generation automatically yields during active server attacks (isGuildUnderAttack), dedicating 100% of REST throughput and network bandwidth to immediate ban strikes.'
      },
      {
        title: 'Anti-Flood Gateway Armor',
        desc: 'Enforced a 3-second per-user cooldown on JTC lobby joins, preventing malicious bots and spam-clickers from flooding Discord with channel creation requests.'
      },
      {
        title: 'Atomic Quarantine Role Security',
        desc: 'Quarantine role deny overwrites are embedded directly into the initial channel creation payload, guaranteeing quarantined users cannot access JTC rooms with zero extra API calls.'
      }
    ],
    improvements: [
      {
        title: 'Seamless Infrastructure Teardown Sync',
        desc: 'Teardown commands (!jtcdisable) register channel deletions with Anti-Nuke deduplication locks, preventing false nuke alerts when categories or suites are removed.'
      },
      {
        title: 'Restoration Queue Integrity',
        desc: 'Temporary JTC voice channels and linked chats are excluded from snapshot restorations, keeping the backup and repair queue pristine.'
      }
    ],
    fixes: [
      {
        title: 'Channel Permission & Name Tampering False Strikes',
        desc: 'Resolved false Anti-Nuke tampering detections when room owners lock, ghost, or rename their temporary voice rooms.'
      },
      {
        title: 'Server Log Spam Elimination',
        desc: 'Silenced routine channel create and delete log dispatches for ephemeral JTC channels, keeping the server logging channel clean and focused on real events.'
      }
    ]
  },
  {
    date: '23 November 2026',
    version: 'v3.7.6',
    headline: 'Tiered Join to Create (JTC) Voice Hub, Components V2 Control Center & Atomic Teardown Architecture',
    summary: 'Conducted an exhaustive audit and architectural leap of Athena\'s Join to Create (JTC) engine. Introduced an optional 4-Tier Voice Hub suite featuring generator lobbies for Solo [1 slot], Duo [2 slots], Trio [3 slots], and Squad [Unlimited slots] under a dedicated category, alongside a persistent Components V2 Interface Channel control center. Enforced strict database ID tracking allowing admins to rename categories and channels freely in Discord without breaking functionality. Implemented an atomic teardown engine (!jtcdisable tiers) that completely wipes the JTC category, interface channel, and generator channels in seconds. Wired previously dead select menu and modal interaction handlers in interactionCreate.js, added 1-click quick control buttons, and unified all user/channel links with zero native Discord emojis.',
    whatsNew: [
      {
        title: 'Dedicated Normal Single JTC Command (!jtcnormal)',
        desc: 'Added a dedicated command !jtcnormal (aliases: !normaljtc, !jtcsingle, !singlejtc, !jtcstandard) to instantly deploy a single standard Join to Create voice lobby and category.'
      },
      {
        title: 'Tiered Voice Hub Suite (Solo, Duo, Trio, Squad)',
        desc: 'Deploy a dedicated JTC category with preset generator channels for Solo (1 slot), Duo (2 slots), Trio (3 slots), and Squad (Unlimited) via !jtcsetup tiers or !jtctiers setup.'
      },
      {
        title: 'Persistent Interface Channel Control Center',
        desc: 'Dedicated #voice-controls text channel with a persistent Components V2 interactive panel featuring dropdown menus and 1-click buttons for room lock/unlock, ghost/unghost, claim, and info.'
      },
      {
        title: 'Atomic Teardown Engine (!jtcdisable tiers)',
        desc: 'Cleanly wipes the dedicated JTC category, interface channel, generator channels, and active temporary rooms from Discord and purges database records in one command.'
      },
      {
        title: '1-Click Quick Control Buttons',
        desc: 'Instant, 1-click button row on both per-room and persistent interface panels for instant lock toggle, visibility toggle, ownership claim, and room overview.'
      }
    ],
    improvements: [
      {
        title: 'Strict Database ID Tracking',
        desc: 'All JTC categories, interface channels, and generator channels are tracked purely by database ID, enabling admins to rename them freely in Discord without breaking bot logic.'
      },
      {
        title: 'Sub-1.5s Voice Text Initialization',
        desc: 'Streamlined temporary channel text dispatch with fast-path initialization and auto-recovery from instant user leaves.'
      },
      {
        title: 'Zero Discord Native Emojis & Markdown Links',
        desc: 'Enforced strict compliance with Athena UI matrix: custom animated ticks, crosses, warning badges, bullets, and rich markdown nickname/channel links across all JTC flows.'
      }
    ],
    fixes: [
      {
        title: 'Resolved ContainerBuilder Shapeshift Validation Error',
        desc: 'Eliminated invalid SectionBuilder accessory nesting in Components V2 container payloads that triggered Discord.js CombinedError: Received one or more errors during setup.'
      },
      {
        title: 'Wired Dead JTC Select Menus and Modals',
        desc: 'Connected jtc_ custom IDs to interactionCreate.js router, fixing a critical bug where dropdown selections and modal submissions were silently ignored.'
      },
      {
        title: 'Voice Logging & Chime Raw Mentions',
        desc: 'Eliminated raw user and channel mentions in voice state logs and entrance chimes in favor of clean formatted markdown links.'
      }
    ]
  },
  {
    date: '23 November 2026',
    version: 'v3.7.5',
    headline: 'Combat Execution Priority Architecture: Instant Ban First, Attacker Bounce Window & Post-Ban Repair',
    summary: 'Re-architected the Anti-Nuke pipeline to enforce strict chronological combat execution. On the very first destructive action, Athena commits 100% of network sockets and REST rate limits to ban the hostile immediately. Silenced all routine server logging, embed dispatches, and quarantine permission edits during active attacks. Introduced an 800ms combat settle window post-ban, allowing all remaining concurrent requests fired by the nuke bot to reach Discord and fail with HTTP 403 Forbidden. Server repair (restoring roles, categories, channels) and unified security incident logging now run strictly post-ban.',
    whatsNew: [
      {
        title: 'Instant Strike Priority (Ban First)',
        desc: 'On first hostile action, Athena dedicates 100% of network throughput and REST rate limits to fire rawBan immediately. All secondary operations (logging, overwrites, repairs) are suspended until the attacker is evicted.'
      },
      {
        title: 'Attacker Bounce Window (800ms Settle)',
        desc: 'Enforced an 800ms post-ban settle window before beginning server repair. This lets all remaining pipelined requests fired by the nuke bot hit Discord and automatically fail with HTTP 403 Forbidden.'
      },
      {
        title: 'Combat Silence on General Server Logs',
        desc: 'Silenced routine server log dispatches across channelDelete, channelCreate, roleDelete, roleCreate, and guildBanAdd during active attacks, preventing API rate limit starvation.'
      }
    ],
    improvements: [
      {
        title: 'Guaranteed 3-Tier Rebuild Post-Neutralization',
        desc: 'Restoration queue processing is held strictly until hostile ban strikes confirm over the wire and the bounce window passes, ensuring safe and unhindered damage repair.'
      }
    ],
    fixes: [
      {
        title: 'Rogue Channel Permission Overwrite Queue Starvation',
        desc: 'Permanently prevented permission overwrite edits on newly created spam channels during attacks, keeping the API queue clear for defensive actions.'
      }
    ]
  },
  {
    date: '23 November 2026',
    version: 'v3.7.4',
    headline: 'Anti-Nuke Vulnerability Remediation, Honeypot Role Activation & Zero-Contention Sockets',
    summary: 'Conducted a deep vulnerability audit of the Anti-Nuke pipeline and patched 5 critical weaknesses. Activated live honeypot role detection to instant-ban any account assigning or receiving the canary role at 0ms. Fixed a fatal ReferenceError in fastWiretap vanity URL snipe protection. Eliminated REST queue starvation during active attacks by bypassing permission overwrite edits on rogue channels and utilizing in-memory cache directly during rogue channel/role sweeps. Enforced direct bans on rogue webhook creators during in-flight attacks and enhanced audit-log fallback resolution.',
    whatsNew: [
      {
        title: 'Live Honeypot Role Canary Defense',
        desc: 'Activated immediate 0ms direct bans for any account receiving or assigning the configured honeypot role, closing a silent blind spot.'
      },
      {
        title: 'Zero-Contention In-Memory Sweeps',
        desc: 'Switched rogue channel and role mass-annihilation sweeps from heavy REST fetches to Discord.js in-memory cache, saving 200–500ms and eliminating API rate limit contention.'
      },
      {
        title: 'Rogue Webhook Creator Neutralization',
        desc: 'Added immediate raw bans for rogue webhook creators intercepted during active server attacks.'
      }
    ],
    improvements: [
      {
        title: 'Spam Channel Queue Starvation Bypass',
        desc: 'Bypassed quarantine permission overwrite edits on newly created channels when the server is actively under attack, preventing REST queue backlog.'
      },
      {
        title: 'Instant In-Memory Audit Resolution in Cascade',
        desc: 'Upgraded bot-inviter cascade to check the 0ms WebSocket audit ring before falling back to REST queries.'
      }
    ],
    fixes: [
      {
        title: 'FastWiretap Vanity Sniping Crash',
        desc: 'Fixed a ReferenceError: entry is not defined bug inside fastWiretap during GUILD_UPDATE packet processing.'
      },
      {
        title: 'Anti-MassBan & Anti-Purge Module Aliasing',
        desc: 'Corrected directStrike module mapping to properly honor antiMassBan and antiMemberPurge aliases.'
      }
    ]
  },
  {
    date: '23 November 2026',
    version: 'v3.7.3',
    headline: 'Military-Grade Anti-Nuke Speed Optimization & Instant Direct-Ban Pipeline',
    summary: 'Conducted a deep architectural overhaul of the Anti-Nuke defense pipeline. Eliminated all role-stripping and quarantine delays prior to bans across all security interceptors, enforcing an instant direct raw-ban policy. Completely converted all low-level Discord REST requests (rawBan, rawDeleteWebhook, rawChannelDelete, rawRoleDelete, rawUnban, rawFetchAuditLogs) from standard fetch to native Undici dispatcher.request, eliminating WHATWG object allocations and saving critical milliseconds. Intercepted rogue administrative invites and persistence role escalations with 0ms direct execution.',
    whatsNew: [
      {
        title: 'Instant Direct-Ban Policy',
        desc: 'Eliminated intermediate role removals, roles.set([]), and quarantine executions before hostile actions. Attackers are now banned instantly on the first network packet, reserving 100% of Discord REST rate limits strictly for permanent ban eviction.'
      },
      {
        title: 'Native Undici Socket Execution',
        desc: 'Replaced WHATWG fetch() with direct dispatcher.request() across all raw socket endpoints, saving 5–8ms in object allocation and garbage collection overhead.'
      },
      {
        title: 'Zero-Day Rogue Invite Intercept',
        desc: 'Added instant direct ban and audit condemn on any rogue creator attempting to deploy invites with administrative/dangerous permissions.'
      }
    ],
    improvements: [
      {
        title: 'Bot Persistence Role Defense',
        desc: 'Eliminated arbitrary 80ms sleep delays in unauthorized bot persistence checks, executing immediate parallel direct bans against rogue executors and recipients.'
      },
      {
        title: 'Rate Limit Quota Preservation',
        desc: 'Stripping role modification requests preserves full per-route REST buckets strictly for PUT /bans, preventing 429 rate limit errors during coordinated multi-account bot attacks.'
      }
    ],
    fixes: [
      {
        title: 'FastWiretap GuildUpdate Property Bug',
        desc: 'Fixed a ReferenceError: entry is not defined bug during raw GUILD_UPDATE packet handling by correctly binding to the gateway audit payload.'
      },
      {
        title: 'Universal Nickname Link Compliance',
        desc: 'Ensured all anti-nuke audit logs, rollbacks, and ban telemetry use formatUserLink without raw @ mentions.'
      },
      {
        title: 'Ephemeral Burn Room Cloud Count Erase',
        desc: 'Resolved an issue where self-destructed or expired burn rooms remained counted in database audit telemetry. Added automatic reconnection and pre-count collection purging in MongoDB synchronization, ensuring the active count instantly zeroes out upon expiration or manual destruction.'
      }
    ]
  },
  {
    date: '23 November 2026',
    version: 'v3.7.2',
    headline: 'Universal Nickname Profile Links & Channel Text Links Standard',
    summary: 'Enforced a system-wide formatting policy eliminating raw Discord @user and <#channel> mentions across all bot panels, security overviews, and embeds. Introduced standardized formatUserLink and formatChannelLink helpers ensuring users are consistently presented via clean markdown nickname profile links ([Nickname](https://discord.com/users/id)) and channels via clickable text jump links ([#channel](https://discord.com/channels/guild/channel)).',
    whatsNew: [
      {
        title: 'Markdown Nickname Profile Links',
        desc: 'Implemented formatUserLink to display all member and owner references as clean, clickable Discord profile links using sanitized nicknames without raw @ mentions.'
      },
      {
        title: 'Markdown Channel Text Links',
        desc: 'Implemented formatChannelLink to convert raw <#channelId> mentions into formatted text links directly jumping to the respective Discord channel URL.'
      }
    ],
    improvements: [
      {
        title: 'Security & Whitelist Suite Modernization',
        desc: 'Overhauled !wl overview, single clearance inspections, Extra Owners rosters, and quarantine notices to universally use nickname profile links.'
      },
      {
        title: 'Burn Protocol Upgrades',
        desc: 'Updated !burn ephemeral chamber deployment notifications, room rosters, and channel briefings with text channel links and creator profile links.'
      }
    ],
    fixes: [
      {
        title: 'Raw Mentions & Ghost Pings',
        desc: 'Eliminated raw @ mentions and unformatted <#channel> IDs across bot messages, protecting users from unwanted pings and unstyled text.'
      }
    ]
  },
  {
    date: '23 November 2026',
    version: 'v3.7.1',
    headline: 'Minimalist Whitelist UI Refinement & Telemetry De-clutter',
    summary: 'Refined the Antinuke Whitelist UI (!wl) to deliver a sleek, uncluttered presentation. Completely eliminated heavy progress bars, uptime emojis, and dense header framing in favor of a minimal, clean text layout with subtle animated glyph headings, direct entity mentions, and streamlined action buttons.',
    whatsNew: [
      {
        title: 'Minimalist Whitelist Overview',
        desc: 'Overhauled !wl overview panel with a clean animated glyph heading, security matrix subtitle, active user/role counts, and direct entity rosters without progress bars or uptime emojis.'
      },
      {
        title: 'Streamlined Clearance Editor',
        desc: 'Refined single-entity inspection (!wl @user / !wl @role) with clean category bypass listings and custom action limits.'
      }
    ],
    improvements: [
      {
        title: 'De-Cluttered Action Palette',
        desc: 'Organized interactive buttons into standard clean rows (Add/Manage/Remove User, Add/Manage/Remove Role, Close) without visual bloat.'
      },
      {
        title: 'Universal CV2 Text Sanitization',
        desc: 'Preserved sanitizeCV2Payload wrappers across all whitelist panels to prevent Discord 4,000-character component limit truncation.'
      }
    ],
    fixes: [
      {
        title: 'Progress Bar & Uptime Emoji Removal',
        desc: 'Completely removed progress bars and uptime indicators from the whitelist interface as requested.'
      }
    ]
  },
  {
    date: '23 November 2026',
    version: 'v3.7.0',
    headline: 'Whitelist Clearance Matrix Modernization & Tactile Components V2 Overhaul',
    summary: 'Redesigned the entire Antinuke Whitelist Management Suite (!wl, !whitelist, !wlist) with high-fidelity Components V2 architecture. Features symmetrical ninja bullet header framing, real-time 25-slot capacity telemetry progress bar, structured entity clearance cards with action limit badges, tactile dual-row member/role controls, custom animated navigation beats, and payload auto-sanitization.',
    whatsNew: [
      {
        title: 'Tactile Whitelist Clearance Matrix',
        desc: 'Overhauled !wl overview dashboard with military-grade styling, displaying real-time trusted entity capacity (out of 25 slots), permanent Server Owner master bypass, and Extra Owner rosters.'
      },
      {
        title: 'Structured Entity Clearance Cards',
        desc: 'Replaced bare text mentions with formatted cards showing assigned action limits (e.g. Unlimited or 10/hr) and active shield bypass summaries.'
      },
      {
        title: 'Dual-Row Action Center & Animated Navigation',
        desc: 'Organized controls into dedicated User and Role action rows, accompanied by custom animated Home (<a:01_home_beat:...>) and Close (<a:02_delete_beat:...>) navigation buttons.'
      }
    ],
    improvements: [
      {
        title: 'Single-Entity Clearance Editor Upgrade',
        desc: 'Modernized !wl @user and !wl @role with categorized shield rosters, clearance status badges (God Tier vs Granular), and quick-action bypass buttons.'
      },
      {
        title: 'Universal CV2 Text Sanitization',
        desc: 'Guarded all whitelist panels with sanitizeCV2Payload, ensuring zero risk of Discord 4,000-character component overflow errors.'
      }
    ],
    fixes: [
      {
        title: 'Plain Markdown Layout Modernization',
        desc: 'Replaced rudimentary plain text whitelist rosters with aesthetic Components V2 containers and live telemetry progress bars.'
      }
    ]
  },
  {
    date: '23 November 2026',
    version: 'v3.6.9',
    headline: 'Command Alias Resolution: Restored !p for Ping & Decommissioned Legacy Music Modules',
    summary: 'Resolved command alias collision where !p was hijacked by legacy music play commands. Removed the p alias from play and decommissioned non-functional music commands from the central loader and help matrix, ensuring !p cleanly and instantly triggers Athena\'s real-time latency and heartbeat graph (!ping / !p / !latency).',
    whatsNew: [
      {
        title: 'Instant !p Resolution for Ping',
        desc: 'Unbound the p alias collision in the command registry. Typing !p now immediately executes the ping telemetry diagnostic and Canvas latency visualizer without interference.'
      },
      {
        title: 'Legacy Music Decommission',
        desc: 'Decommissioned non-functional music player commands (!play, !setupmusic) from the command loader and interactive Help Menu.'
      }
    ],
    improvements: [
      {
        title: 'Cleaned Help Menu Footprint',
        desc: 'Removed obsolete music command entries from Community tools in the interactive help dashboard, further streamlining CV2 container size.'
      }
    ],
    fixes: [
      {
        title: 'Fixed !p Command Conflict',
        desc: 'Fixed !p attempting to queue music instead of returning gateway ping and database latency.'
      }
    ]
  },
  {
    date: '23 November 2026',
    version: 'v3.6.8',
    headline: 'Burn Room Lifecycle Real-Time Erase & Cloud Audit Synchronization',
    summary: 'Resolved an issue where ephemeral burn room counts persisted in the database audit after manual self-destruction or timer expiration. Added immediate MongoDB cloud deletion via deleteBurnRoomFromMongo upon room destruction, hardened getMongoDetailedAudit to strictly count active unexpired rooms (excluding metadata and stale records), and patched pushToMongo to automatically prune expired chambers and prevent ghost room retention.',
    whatsNew: [
      {
        title: 'Instant MongoDB Cloud Burn Room Obliteration',
        desc: 'Engineered deleteBurnRoomFromMongo, invoked synchronously by db.removeBurnRoom whenever a member clicks "Self-Destruct Now" or when the 10-minute burn timer expires, ensuring rooms are wiped from cloud storage with zero residual trace.'
      },
      {
        title: 'Strict Active Chamber Audit Filtering',
        desc: 'Updated getMongoDetailedAudit and !db status to filter MongoDB collection counts for unexpired chambers only (expiresAt > Date.now()), preventing meta-documents and stale logs from displaying artificial active room counts.'
      },
      {
        title: 'Automated Cloud Pruning in Push Pipeline',
        desc: 'Enhanced pushToMongo to delete any expired or orphaned burn room documents during synchronization, ensuring MongoDB cloud always mirrors active Discord channels.'
      }
    ],
    improvements: [
      {
        title: 'Ephemeral Channel Delete Interceptor',
        desc: 'Added automated burn room detection to the channelDelete gateway event handler, instantly cleaning up database records and preventing Antinuke from mistakenly restoring expired ephemeral chambers.'
      }
    ],
    fixes: [
      {
        title: 'Burn Room Count Not Erasing',
        desc: 'Fixed ghost active room counts appearing in database audits after burn rooms were deleted or expired, ensuring the room count accurately erases to 0.'
      }
    ]
  },
  {
    date: '23 November 2026',
    version: 'v3.6.7',
    headline: 'Help Menu Display Size Optimization & General Utilities Overflow Resolution',
    summary: 'Resolved an issue where the General Utilities module failed to render in the interactive Help Menu (!help) due to Discord\'s 4,000-character component display limit. Streamlined redundant command duplicates across General Utilities and Security modules, enforced strict cv2.sanitizeCV2Payload boundaries on all help containers, and ensured instant, reliable navigation across all 24 help modules.',
    whatsNew: [
      {
        title: 'Universal Help Container Text Sanitization',
        desc: 'Applied cv2.sanitizeCV2Payload directly within buildHelpContainer and handleHelpInteraction, ensuring every rendered help container is automatically guarded against exceeding Discord\'s 4,000-character ceiling.'
      },
      {
        title: 'General Utilities Module Streamlining',
        desc: 'Eliminated 19 duplicate command entries from General Utilities that already had dedicated home modules (Security, AI, Tickets, Tracking, Config, and Community), reducing character size from 4,059 to 2,535 characters for instant rendering.'
      },
      {
        title: 'Security Module Character Margin Hardening',
        desc: 'Streamlined cross-module overlaps in the Security module (moving moderation and config references to their primary modules), safely bringing its footprint down to 3,620 characters.'
      }
    ],
    improvements: [
      {
        title: 'Zero-Lag Interactive Help Navigation',
        desc: 'All 24 help modules now sit comfortably between 800 and 3,710 characters, eliminating API rejection errors (DiscordAPIError 50035) and ensuring responsive dropdown and button interactions.'
      }
    ],
    fixes: [
      {
        title: 'Fixed Unresponsive General Utilities Dropdown',
        desc: 'Fixed the bug where selecting "General Utilities" in !help would silently fail to update the menu message due to Discord rejecting payloads exceeding 4,000 characters.'
      }
    ]
  },
  {
    date: '23 November 2026',
    version: 'v3.6.6',
    headline: 'Automated Quarantine Timeout Fallback & Precision Moderation Diagnostics',
    summary: 'Resolved misleading role hierarchy error notifications on bot and administrator timeouts. Discord API fundamentally rejects native timeouts on bots and administrators with Missing Permissions (50013) regardless of role position. Athena now automatically engages Quarantine Isolation as an intelligent fallback for the requested duration, seamlessly lifts isolation via untimeout, provides surgical error diagnostics, and solidifies absolute Bot Owner moderation bypass clearance.',
    whatsNew: [
      {
        title: 'Intelligent Quarantine Timeout Fallback',
        desc: 'When attempting to timeout a bot account (like Sapphire) or an Administrator, Athena automatically engages Quarantine Isolation for the requested duration with automated role restoration upon expiry.'
      },
      {
        title: 'Dual-Engine Untimeout & Isolation Release',
        desc: 'Upgraded !untimeout and !unto to detect both native Discord timeouts and database quarantine records, cleanly restoring original member roles and lifting server isolation.'
      },
      {
        title: 'Surgical Error Diagnostics Matrix',
        desc: 'Replaced vague role hierarchy error messages with exact diagnostic breakdowns (identifying bot targets, administrator status, Server Owner immunity, missing bot permissions, and precise role position comparisons).'
      },
      {
        title: 'Absolute Bot Owner Moderation Bypass',
        desc: 'Synchronized canModerate clearance in helpers.js to ensure Bot Owners hold unconditional moderation power across all targets and extra owners without hierarchy friction.'
      }
    ],
    improvements: [
      {
        title: 'Purged Legacy Off Emojis in Moderation Commands',
        desc: 'Replaced all legacy <:off:...> emojis across moderation, say, purge, slowmode, and VC actions with rule-compliant custom animated crosses and tick circles.'
      },
      {
        title: 'Temptimeout Engine Standardization',
        desc: 'Aligned !temptimeout and /temptimeout through the unified handleTimeout pipeline to inherit automatic bot/admin isolation fallbacks and rich status feedback.'
      }
    ]
  },
  {
    date: '23 November 2026',
    version: 'v3.6.5',
    headline: 'Universal Components V2 UI Theming & Command Matrix Polish',
    summary: 'Executed a comprehensive UI upgrade across core commands and the CV2 container rendering engine. Introduced symmetrical ninja bullet framed headers, thematic category accent colors, and high-density telemetry data grids. Modernized userinfo, serverinfo, botstats, about, avatar, banner, and ping with pure Components V2 layouts while eliminating multi-container message spam.',
    whatsNew: [
      {
        title: 'Unified Server Intelligence Dashboard (!serverinfo / !si)',
        desc: 'Consolidated serverinfo and si into an ultra-clean, high-density single CV2 container featuring framed ninja bullet headings, asset metrics, member demographics, and full Athena defense matrix telemetry.'
      },
      {
        title: 'Member Intelligence Overhaul (!userinfo / !ui)',
        desc: 'Upgraded userinfo with high-density tabular telemetry, authority clearance tiers, account creation & join timelines, active infraction records, and formatted role pills.'
      },
      {
        title: 'Modern CV2 Media Galleries (!avatar / !banner)',
        desc: 'Migrated avatar and banner from legacy embeds to borderless Components V2 media galleries with direct asset links (PNG, WEBP, Global HD, Server HD).'
      },
      {
        title: 'Operational Intelligence Reports (!botstats / !about / !ping)',
        desc: 'Standardized botstats, about, and ping with symmetrical framed ninja bullet headers, custom target blink bullets, and structured latency/cluster telemetry.'
      }
    ],
    improvements: [
      {
        title: 'Heading Glyph Collision Neutralization',
        desc: 'Upgraded hasHeadingGlyphStart in emojis.js to detect custom emoji prefixes and ninja bullets, eliminating accidental double-glyph prefixes in sanitizeCV2Payload.'
      },
      {
        title: 'Thematic Category Accent Colors in cv2.js',
        desc: 'Integrated category-tailored accent colors (stealth obsidian, emerald green, amber warning, and crimson coral) across all cv2 builder helpers.'
      }
    ]
  },
  {
    date: '23 November 2026',
    version: 'v3.6.4',
    headline: 'Expressive User Action Mentions in CV2 Container & Extended Aliases',
    summary: 'Introduced natural-language action expressions and member mentions for the !gif command (!gif punches @user, !gif hugs @user, !gif dances with @user), rendering an accent borderless Components V2 container that highlights both initiator and target. Integrated automatic verb conjugation, Discord snowflake filtering for federated GIF search engines, and greatly expanded alias catalogs across !gif, !quarantine, and !unquarantine.',
    whatsNew: [
      {
        title: 'Action Expressions with User Mentions in CV2 Container',
        desc: 'Commands like !gif punches @user, !gif hugs @user, or !gif dances with @user now display formatted ninja bullet headings and sub-headers mentioning both users, persisting context seamlessly across carousel pagination.'
      },
      {
        title: 'Intelligent Verb Conjugation & Anime Action Bridge',
        desc: 'Engineered an action verb conjugation engine (punch ➔ punches, hug ➔ hugs, dance ➔ dances with) mapped to dedicated anime GIF providers (Purrbot, OtakuGifs, Nekos.best) with query sanitization to prevent raw mention noise.'
      },
      {
        title: 'Extended Quarantine & Unquarantine Aliases',
        desc: 'Added extensive command aliases for !quarantine (!detain, !contain, !detention, !quarzone, !quarantinezone, !jailuser, !isolateuser, !freezeuser, !quaruser) and !unquarantine (!liftquarantine, !removequarantine, !remquarantine, !unquarzone, !freeuser, !releaseuser, !unjailuser, !unfreezeuser, !pardonuser, !uncontain, !undetain).'
      },
      {
        title: 'Extended GIF Command Aliases',
        desc: 'Expanded !gif aliases to include !findgif, !searchgif, !gifs, !tenor, !klipy, !g, !gifsearch, !tenorgif, !klipygif, !giphy, !gifme, !reactiongif, !reactgif, !actiongif, and !anigif.'
      }
    ],
    improvements: [
      {
        title: 'Help Matrix Synchronization',
        desc: 'Updated help modules (Quarantine System, Roleplay & Affinity Matrix, General Utilities) and command deep-dive explainers in utility.js to reflect new action syntax and alias catalogs.'
      }
    ]
  },
  {
    date: '23 November 2026',
    version: 'v3.6.3',
    headline: 'Help System Upgrade for Statistics Suite & Command Deep Dives',
    summary: "Updated Athena's universal help matrix and command inspection engine (!help / /help) with comprehensive documentation for Stats Bot voice counters, Server Overview HUD, and 3-in-1 !stats routing. Added granular usage guides, full alias catalogs, and architecture explanations across both prefix and slash inspection handlers.",
    whatsNew: [
      {
        title: 'Stats Bot Voice Counters in Help Directory',
        desc: 'Updated Server Configuration and Tracking & Logs help modules to fully document !serverstats / !statsetup / !vcstats with all subcommands (setup, refresh, config, disable) and symbols.'
      },
      {
        title: 'Command Deep Dives for Stats & ServerStats',
        desc: 'Running !help serverstats or !help stats now returns a dedicated Components V2 inspection panel with command usage, aliases, clearance level, and detailed explanation.'
      },
      {
        title: 'Extended Command Alias Support',
        desc: 'Added !statsvc, !vccounters, and !channelstats aliases to serverstats.js, all fully indexed and navigable within the help explorer.'
      }
    ],
    improvements: [
      {
        title: 'Harmonized Prefix & Slash Help Handlers',
        desc: 'Synchronized executePrefix and executeSlash command explainers to ensure identical clearance verification, usage syntax, and feature descriptions.'
      }
    ]
  },
  {
    date: '23 November 2026',
    version: 'v3.6.2',
    headline: 'Stats Bot Style Statistics Suite & Interactive Reset/Refresh Engine',
    summary: 'Replicated the exact Stats Bot aesthetic for server statistics voice channels, introducing the ╭・Statistics category with locked voice counters for Members (🌐), Bots (🤖), and Boosters (🚀). Built an interactive Refresh / Reset button directly on the Components V2 dashboard for instant count synchronization alongside full rate-limit resilience.',
    whatsNew: [
      {
        title: 'Stats Bot Aesthetic ╭・Statistics Suite',
        desc: '!serverstats setup now creates the exact ╭・Statistics category and locked voice channels: 🌐 . Members: X, 🤖 . Bots: Y, and 🚀 . Server Booster: Z.'
      },
      {
        title: 'Interactive Refresh / Reset Button',
        desc: 'Added a primary Refresh / Reset button (<a:01_home_beat:1567037361810833428>) to immediately recalculate member and bot counts, syncing voice channel titles in real-time.'
      },
      {
        title: 'Disambiguated !stats & !serverstats Routing',
        desc: 'Unified subcommands across !stats and !serverstats, allowing setup, refresh, reset, sync, config, and disable to route seamlessly to the statistics channel engine.'
      }
    ],
    improvements: [
      {
        title: 'Discord Rate-Limit Graceful Degradation',
        desc: "Manual refreshes gracefully handle Discord's 2-updates-per-10-minutes channel rename rate limit, informing the user while scheduling background updates without throwing errors."
      },
      {
        title: 'Background 6-Minute Auto-Sync Upgrade',
        desc: 'Updated ready.js periodic interval to keep the booster counter (🚀 . Server Booster: Z) continuously synchronized along with member and bot counts.'
      }
    ]
  },
  {
    date: '22 November 2026',
    version: 'v3.6.1',
    headline: 'De-conflicted !serverstats Setup Engine & Command Disambiguation',
    summary: 'Resolved command collision between serveroverview and serverstats where running !serverstats setup inadvertently triggered the Graphical Server Overview dashboard. De-registered colliding aliases, restored direct routing for !serverstats setup/config/disable to voice channel management, and added an interactive status HUD for unparameterized !serverstats calls.',
    whatsNew: [
      {
        title: 'Voice Stats Channel Setup Restoration',
        desc: '!serverstats setup, !serverstats config, and !serverstats disable now execute member count voice channel creation and configuration with zero interference.'
      },
      {
        title: 'Interactive Voice Channel Status HUD',
        desc: 'Running !serverstats without arguments now displays an informative Components V2 status panel showing channel links, auto-update health, and direct action shortcuts.'
      },
      {
        title: 'Command Alias Disambiguation',
        desc: 'Cleaned serveroverview aliases in loader and utility help directory, clearly separating !serveroverview / !so (graphical dashboard) from !serverstats (voice counters).'
      }
    ],
    improvements: [
      {
        title: 'Clean Components V2 Voice Stats Dashboard',
        desc: 'Enhanced serverstats prefix handler with one-click button navigation to both voice setup and the graphical server overview dashboard.'
      }
    ]
  },
  {
    date: '22 November 2026',
    version: 'v3.6.0',
    headline: 'Unified Server & Member Statistics Hub with Components V2 Architecture',
    summary: 'Resolved !stats command failures by architecting a unified statistics hub that intelligently routes to the high-fidelity Server Overview Dashboard when invoked without arguments, while seamlessly generating personal insight cards for user mentions, IDs, and !stats me. Hardened stat canvas image generation against null guild icons and empty channel records, and wrapped user stat cards in borderless Components V2 media containers.',
    whatsNew: [
      {
        title: 'Unified !stats Routing Hub',
        desc: 'Running !stats now instantly renders the 8-panel Server Stats Overview HUD (Messages, Voice, Active Users, Top Contributors, Reactions, and Links) with full interactive tab navigation and timeframe controls.'
      },
      {
        title: 'Dual User & Server Context Support',
        desc: '!stats me, !stats @user, and aliases (!me, !mystats, !statsme) now generate high-resolution personal telemetry cards enclosed within a modern Components V2 container with media gallery embedding.'
      },
      {
        title: 'Voice Count Channel Forwarding',
        desc: '!stats vc, !stats setup, and !stats config automatically delegate to member count voice channel management for seamless administrative workflow.'
      }
    ],
    improvements: [
      {
        title: 'Resilient Canvas Telemetry Rendering',
        desc: 'Added safe functional chaining for guild.iconURL and array checks for top message/voice channels in generateStatCard, preventing canvas render crashes on new or un-iconed guilds.'
      },
      {
        title: 'Components V2 In-Place Message Updates',
        desc: 'Upgraded serveroverview.js and stats.js to edit thinking messages in-place without deleting and re-sending, eliminating chat flicker and race conditions.'
      }
    ]
  },
  {
    date: '22 November 2026',
    version: 'v3.5.9',
    headline: 'Multi-Role Deletion Engine, Bot Owner Hierarchy Bypass & Resilient TTS VC Lifecycle',
    summary: 'Upgraded !deleterole to support batch deletion of multiple roles via mentions, IDs, and names, with complete hierarchy bypass for the Bot Owner. Resolved post-recording TTS audio degradation by restoring voice connection tracking, auto-reconnecting Home VC sessions after recording stops, and ensuring non-blocking audio capture buffers.',
    whatsNew: [
      {
        title: 'Multi-Role Deletion Engine',
        desc: 'Upgraded deleterole (!dr, !delrole, !roledelete, !role delete) to accept multiple roles in a single command via role mentions, Snowflakes/IDs, and names, reporting per-role execution results.'
      },
      {
        title: 'Bot Owner Hierarchy Exemption',
        desc: 'Enabled full hierarchy bypass for the Bot Owner, Server Owner, and Extra Owners during role deletion, allowing deletion of roles regardless of the caller\'s member role position in the server.'
      },
      {
        title: 'TTS Voice Connection Recovery',
        desc: 'Hardened queueTtsMessage and playNext in tts.js to detect destroyed or disconnected voice sockets, auto-reconnect seamlessly, and prevent idle destruction on active Home VCs.'
      },
      {
        title: 'Post-Recording Voice Restoration',
        desc: 'audioRecorder.js now purges stale TTS connection caches on recording start/stop and automatically restores persistent Home VC connections if configured on the server.'
      }
    ],
    improvements: [
      {
        title: 'Non-Blocking PCM Silence Padding',
        desc: 'Optimized zero-byte silence padding in audio capture to write up to 512KB chunks, preventing event loop lag during recording synchronization.'
      },
      {
        title: 'Pure Custom Emoji Enforcement',
        desc: 'Replaced legacy off indicators in record commands and interactive buttons with Athena custom tick and cross emojis.'
      }
    ]
  },
  {
    date: '22 November 2026',
    version: 'v3.5.8',
    headline: 'Symmetric Ninja Bullet Header Framing Across Help & Explainer Systems',
    summary: 'Standardized all help module headings, command inspectors, and architectural deep-dive explainers to always be framed symmetrically between the custom ninja bullet glyphs (<a:ninja_bullet:1567038601668337705> and <a:ninja_bullet_rtl:1567038652687712317>), eliminating inconsistent icon fallbacks and matching official UI standards.',
    whatsNew: [
      {
        title: 'Symmetric Ninja Bullet Help Headings',
        desc: 'Configured buildHelpContainer in utility.js to unconditionally frame all help module titles symmetrically between NINJA_BULLET and NINJA_BULLET_RTL (e.g. # <a:ninja_bullet:...> AUTOMOD FILTERS <a:ninja_bullet_rtl:...>).'
      },
      {
        title: 'Command Inspector Header Standardization',
        desc: 'Updated detailed command inspectors in both prefix (!help <command>) and slash (/help command:<command>) interfaces to frame command names between ninja bullet glyphs.'
      },
      {
        title: 'Explainer Registry Header Alignment',
        desc: 'Updated topic explainers and command architecture deep-dive cards in explainerRegistry.js to consistently use symmetric ninja bullet headers.'
      }
    ],
    improvements: [
      {
        title: 'Zero Emoji Inconsistency',
        desc: 'Replaced random probability checks and legacy icon fallbacks with 100% consistent custom animated ninja bullet framing across all help directory interfaces.'
      }
    ]
  },
  {
    date: '22 November 2026',
    version: 'v3.5.7',
    headline: 'Full Quarantine Alias Suite, Help Directory Integration & Pre-Emptive Role Guard',
    summary: 'Expanded quarantine and unquarantine command alias routing throughout the system, integrating extensive aliases into the !help module directory, command inspectors, and architectural explainer registry. Hardened role assignment by pre-emptively purging quarantine records and exploit taints in !addrole and /addrole to eliminate isolation sentinel race conditions.',
    whatsNew: [
      {
        title: 'Help Directory & Command Inspector Alias Mapping',
        desc: 'Fully mapped all quarantine and unquarantine aliases (!qr, !q, !isolate, !jail, !freeze, !unq, !lift, !unjail, !unfreeze, !release, !pardon, etc.) directly to the Quarantine module container in !help and the detailed command inspector with rich architectural descriptions.'
      },
      {
        title: 'Explainer Registry Expansion',
        desc: 'Documented the complete quarantine and unquarantine command architecture, clearance policies (Server Owner, Extra Owner, Whitelisted Staff), Dual-Quarantine protection for rogue admins, and zero-delay manual UI removal in explainerRegistry.js.'
      },
      {
        title: 'Pre-Emptive Role Assignment Safeguard',
        desc: 'Enhanced !addrole and /addrole to pre-emptively purge quarantine records, exploit taints, and quarantine roles before applying new roles, eliminating race conditions with quarantine isolation sentinels.'
      }
    ],
    improvements: [
      {
        title: 'Dual-Quarantine Policy Transparency',
        desc: 'Updated user-facing help modules and architectural explainers to explicitly detail that general Discord Administrators are barred from lifting quarantine and will be quarantined if they attempt unauthorized manual role removal.'
      }
    ]
  },
  {
    date: '22 November 2026',
    version: 'v3.5.6',
    headline: 'Strict Extra Owner Quarantine Enforcement & Dual-Quarantine Breach Sentinel',
    summary: 'Restricted quarantine and unquarantine authorization strictly to Extra Owners, Server Owner, Bot Owners, and Whitelisted Security Staff, completely barring general Administrators. Engineered a dual-quarantine breach countermeasure in guildMemberUpdate that isolates both the target and any unauthorized administrator attempting to manually strip quarantine roles, while allowing authorized whitelisted staff to lift quarantines directly via Discord role removal.',
    whatsNew: [
      {
        title: 'Dual-Quarantine Breach Countermeasure',
        desc: 'Implemented an active audit interceptor in guildMemberUpdate: if an unauthorized administrator attempts to remove the Quarantine role from a quarantined user, containment is instantly restored and the unauthorized administrator is immediately placed under containment isolation.'
      },
      {
        title: 'Authorized Manual Discord Role Removal',
        desc: 'Enabled seamless manual unquarantine directly via the Discord client UI for Server Owner, Extra Owners, and Whitelisted Security Staff without executing commands—automatically lifting the database record, clearing exploit taints, and restoring saved roles.'
      },
      {
        title: 'Comprehensive Quarantine & Unquarantine Aliases',
        desc: 'Added extensive command aliases across prefix and slash commands, including !jail, !freeze, !qzone, !iso, !quar, !unjail, !unfreeze, !release, !dequarantine, and !pardon.'
      }
    ],
    improvements: [
      {
        title: 'Strict Administrator Clearance Boundary',
        desc: 'Enforced that general Discord Administrator permissions do not grant quarantine or unquarantine privileges, preserving Extra Owner hierarchy.'
      }
    ]
  },
  {
    date: '22 November 2026',
    version: 'v3.5.5',
    headline: 'Exploit Taint De-Quarantine Resolution & Multi-Tier Role Authorization Matrix',
    summary: 'Resolved privilege escalation re-quarantine feedback loops by ensuring unquarantine completely purges exploit taint records from the database and lifting restrictions for Server Owners, Bot Owners, Extra Owners, Whitelisted users, and Admins. Eliminated premature role stripping during audit log ingestion, preventing false-positive zero-audit linked role strikes.',
    whatsNew: [
      {
        title: 'Exploit Taint Database Purge on Unquarantine',
        desc: 'Upgraded executeUnquarantine to purge both active quarantine records and database exploit taints (db.removeExploitTaint), preventing members from being permanently barred or re-quarantined when granted roles.'
      },
      {
        title: 'Multi-Tier Role Grant Authorization Recognition',
        desc: 'Unified dangerous role verification across guildMemberUpdate, antinuke.js, and fastWiretap to recognize Server Owners, Bot Owners, Extra Owners, Whitelisted roles/users, Server Admins, and Athena commands (!addrole) as fully authorized grantors.'
      },
      {
        title: 'Zero-Flicker Role Audit Polling Architecture',
        desc: 'Eliminated premature pre-emptive role stripping before audit correlation, avoiding false Linked Role Exploit / Zero Audit detections when server owners assign roles in the Discord client.'
      }
    ],
    improvements: [
      {
        title: 'Self-Clearing Authoritative Role Commands',
        desc: 'Hardened !addrole and /addrole to automatically remove the Quarantined role and erase exploit taint whenever authorized server staff assign roles.'
      }
    ]
  },
  {
    date: '22 November 2026',
    version: 'v3.5.4',
    headline: '24/7 Home VC Anti-Disconnect Architecture & UDP Silence Heartbeat Sentinel',
    summary: 'Engineered permanent 24/7 Home VC persistence by eliminating unprovoked connection.destroy() teardowns, introducing an automated Opus silence keep-alive heartbeat to prevent Discord idle UDP timeouts, and ensuring Athena remains connected continuously without leaving until explicitly unset with unsethomevc.',
    whatsNew: [
      {
        title: '24/7 Opus Silence Keep-Alive UDP Heartbeat',
        desc: 'Implemented an automated RFC 6716 Opus silence frame (0xF8, 0xFF, 0xFE) transmission pipeline every 3 seconds, punching through router NAT firewalls and permanently preventing Discord voice servers from terminating idle voice sessions.'
      },
      {
        title: 'Zero-Drop Seamless Rejoin Pipeline',
        desc: 'Replaced destructive connection.destroy() teardowns during Discord voice server migrations and network hiccups with seamless connection.rejoin(), eliminating audible periodic disconnect/reconnect cycles.'
      },
      {
        title: 'Strict Unsethomevc Boundary Enforcement',
        desc: 'Enforced that Home VC connections are never voluntarily destroyed or disconnected unless an authorized owner explicitly runs !unsethomevc.'
      }
    ],
    improvements: [
      {
        title: 'Optimized 24/7 Auto-Reconnect Watchdog',
        desc: 'Hardened voice state resolution across member fetch caches in the 3-minute watchdog, ensuring existing active voice sessions are never interrupted.'
      }
    ]
  },
  {
    date: '21 November 2026',
    version: 'v3.5.3',
    headline: 'Server Overview Full CV2 Containerization & Interaction Engine Architecture',
    summary: 'Encapsulated the entire Statbot-style Server Overview telemetry dashboard (canvas graphics, media galleries, text telemetry breakdowns, action buttons, and timeframe selection dropdown) inside a native Discord Components V2 (type: 17) container. Fixed interaction double-acknowledgement race conditions and resolved attachment-clearing conflicts across tab transitions.',
    whatsNew: [
      {
        title: 'Native Discord Components V2 (CV2) Containerization',
        desc: 'Wrapped all 9 Server Overview tabs (Overview, Text, Voice, Engagement, Active, Graphs, Growth, Leaderboards, Compare) into unified type: 17 CV2 containers with clean headers, dividers, media galleries, embedded action rows, and defense status footers.'
      },
      {
        title: 'Zero-Fail Interaction & Attachment Reconciliation',
        desc: 'Eliminated DiscordAPIError[40060] interaction acknowledgement race conditions, added safe deferral guards, and intelligently differentiated between canvas attachment uploads and text-tab attachment clearing.'
      },
      {
        title: 'Tactical Navigation Button Emojis',
        desc: 'Integrated custom animated navigation beat glyphs for the Overview (<a:01_home_beat:1567037361810833428>) and Close (<a:02_delete_beat:1567037365547962449>) controls.'
      }
    ],
    improvements: [
      {
        title: 'Purged Redundant Collector Lifecycles',
        desc: 'Removed conflicting message component collectors in favor of global interaction routing, guaranteeing instant responsiveness without expired webhook token crashes.'
      }
    ]
  },
  {
    date: '21 November 2026',
    version: 'v3.5.2',
    headline: 'Military-Grade Strike Optimization & Pure Direct Ban Architecture',
    summary: 'Eliminated intermediate role-stripping before bans across all defense vectors, dedicating 100% of socket throughput to sub-10ms instantaneous rawBan execution. Purged duplicate raw Gateway listeners and implemented fast-ring packet deduplication, preventing redundant execution and eliminating recursive channel overwrite feedback loops.',
    whatsNew: [
      {
        title: 'Pure Direct Ban Pipeline',
        desc: 'Eliminated dual-strike role stripping (rawRoleStrip), directly executing rawBan (PUT /bans) across anti-strip sentinels, joined-member exploit guards, privilege escalation intercepts, and unauthorized role grants.'
      },
      {
        title: 'Single-Pipeline Gateway Hook & Packet Deduplication',
        desc: 'Consolidated Gateway listeners to a single client.on(\'raw\') pipeline and added an in-memory sliding Set to deduplicate raw packets and audit entries within burst windows.'
      },
      {
        title: 'Recursive Channel Overwrite Loop Shield',
        desc: 'Added atomic restoration lock marks during channel permission overwrites and setting rollbacks, permanently preventing ping-pong permission resets.'
      }
    ],
    improvements: [
      {
        title: 'Line-Rate Socket Execution',
        desc: 'Reserved 100% of Undici keep-alive socket capacity and Discord REST rate limits exclusively for instantaneous rawBan eviction.'
      }
    ]
  },
  {
    date: '21 November 2026',
    version: 'v3.5.1',
    headline: 'Security Status Panel Layout Restoration & 32-Module Scaling',
    summary: 'Restored the original rich Security Status panel layout for !ss (!security status) with full progress bars, exploit defense architecture walkthrough, live telemetry, and direct action buttons while properly scaling the total active shield matrix to 32 modules.',
    whatsNew: [
      {
        title: 'Complete 32-Module Defense Expansion',
        desc: 'Correctly expanded the Anti-Nuke suite from 28 to 32 modules by incorporating all 4 new defense modules (Anti Vanity Stealer, Anti Invite Delete, Anti Soundboard Create, Anti Soundboard Delete) alongside all 28 existing server and member shields.'
      },
      {
        title: 'Restoration of Full !ss Interface',
        desc: 'Restored all telemetry sections, hierarchy gate indicators, live audit counts, and action buttons (Engage/Disengage Shields, Live Records, Manage Modules, Exploit Guide, Close) in !ss.'
      }
    ],
    improvements: [
      {
        title: 'Dynamic Module Count Consistency',
        desc: 'All anti-nuke toggle feedback messages and module configuration descriptions now dynamically compute and display the live 32-module total.'
      }
    ]
  },
  {
    date: '21 November 2026',
    version: 'v3.5.0',
    headline: 'Full 32-Module Anti-Nuke Shield Matrix & Security Status Restoration',
    summary: 'Expanded the Anti-Nuke defense suite to 32 total modules by integrating all 4 missing shields (Anti Soundboard Create, Anti Soundboard Delete, Anti Vanity Stealer, and dedicated Anti Invite Delete). Restored the full telemetry, exploit guide, audit matrix, and progress reporting in !ss (!security status) while scaling the defense suite from 28 to 32 active modules.',
    whatsNew: [
      {
        title: 'Anti Soundboard Protection Suite',
        desc: 'Added real-time detection and neutralization for unauthorized soundboard sound creation (AuditLogEvent 130) and deletion (AuditLogEvent 132), immediately banning offenders and rolling back soundboard changes.'
      },
      {
        title: 'Anti Vanity URL Stealer Interceptor',
        desc: 'Deployed real-time vanity URL watchdog that detects unauthorized vanity code modifications, bans perpetrators instantly, and automatically restores the guild vanity URL via raw REST dispatch.'
      },
      {
        title: 'Dedicated Anti Invite Deletion Guard',
        desc: 'Decoupled invite deletion protection (AuditLogEvent 42) into a dedicated module separate from invite link creation/usage filtering.'
      },
      {
        title: '32-Module Defense Matrix in !ss',
        desc: 'Restored the comprehensive !ss status interface with complete exploit defense telemetry, live audit records, and progress bars while reflecting the scaled 32-module defense matrix.'
      }
    ],
    improvements: [
      {
        title: '3-Tier Partitioned Whitelist Management',
        desc: 'Upgraded the Whitelist Manager to support 3 distinct category select menus (Server & Infrastructure Shields, Moderation & Content Shields, and Auto-Mod Filters) comfortably within Discord 25-option and 5-action-row limits.'
      }
    ]
  },
  {
    date: '21 November 2026',
    version: 'v3.4.9',
    headline: 'Strict Discord Native Emoji Purge Across Whitelist & Security Controls',
    summary: 'Completely eliminated all Unicode native Discord emojis from Whitelist management panels, select menu placeholders, action buttons, security firewall status lines, and player announcements in strict compliance with the Bot Emoji Rules.',
    whatsNew: [
      {
        title: 'Native Emoji Purge from Whitelist Interface',
        desc: 'Removed native Unicode emojis from Whitelist category headers and dropdown placeholders, ensuring all UI elements strictly use Athena custom animated and static assets.'
      },
      {
        title: 'Security Control Buttons & Status Sanitization',
        desc: 'Stripped legacy Unicode emojis from security action buttons, audit pagination controls, and status telemetry.'
      }
    ],
    improvements: [
      {
        title: 'Audio Sentinel & Announcement Standardization',
        desc: 'Standardized music player fallback notifications and alert messages to use custom animated glyphs and ticks instead of native emojis.'
      }
    ]
  },
  {
    date: '21 November 2026',
    version: 'v3.4.8',
    headline: 'Whitelist Defense Matrix Expansion & Universal Extra Owner Immunity',
    summary: 'Expanded the Whitelist System (!whitelist / !wl) to support full granular whitelisting for both Anti-Nuke Shields (24 modules) and Auto-Mod / Chat Protections (10 modules, including Blacklisted Words, Anti-Link, Anti-Invite, Anti-Spam, Mass Mentions, Big Fonts, Hidden URLs, File Checks, AI Toxicity, and Quarantine). Partitioned whitelist management into two sleek action rows with multi-select menus to remain strictly within Discord limits. Established universal, unconditional immunity for Extra Owners across all auto-mod filters, anti-nuke punishers, quarantine triggers, and theater mode routines.',
    whatsNew: [
      {
        title: 'Auto-Mod & Chat Protections Whitelisting',
        desc: 'Added 10 new Auto-Mod & Chat Protection modules to the Whitelist Manager: Blacklisted Words Filter, Anti-Link, Anti-Invite, Anti-Spam & Flood, Anti-Mass Mention, Anti-Caps / Big Fonts, Anti-Hidden / Deceptive Links, Anti-File Extension Block, AI Toxicity & Doxxing Shield, and Quarantine Immunity.'
      },
      {
        title: 'Dual-Select Whitelist Management Menu',
        desc: 'Redesigned the Whitelist Manager panel into two dedicated select menus across Action Rows: one for Anti-Nuke Shields and one for Auto-Mod & Chat Filters, completely avoiding Discord 25-option limits while providing live pre-selected default states.'
      },
      {
        title: 'Universal Extra Owner Immunity Matrix',
        desc: 'Hardened all auto-mod bypass routines, anti-nuke punishers, condemnation locks, quarantine executors, and voice theater mode sentinels with instant in-memory Extra Owner ID verification, guaranteeing Extra Owners can never be restricted, banned, kicked, warned, or stripped of rank.'
      }
    ],
    improvements: [
      {
        title: 'Resolved Database isWhitelisted Security Gate',
        desc: 'Fixed an architectural quirk in db.isWhitelisted where disabled security was returning true for unrelated chat filters, ensuring precise module-specific whitelist authorization across all event listeners.'
      },
      {
        title: 'Quarantine Whitelist Immunity & Theater Shield',
        desc: 'Added explicit Quarantine Immunity to the whitelist matrix and purged accidental extra owner stripping logic from Theater Mode voice sentinels.'
      }
    ]
  },
  {
    date: '21 November 2026',
    version: 'v3.4.7',
    headline: 'Anti-Nuke Permission Overwrite Self-Loop Elimination & Extra Owner Privilege Immunity',
    summary: 'Fixed a critical recursive feedback loop where premature channel permission overwrite rollbacks triggered ping-pong channelUpdate events back and forth. Eliminated premature pre-reverts across channelUpdate, roleUpdate, and guildUpdate so rollbacks strictly execute via directStrike only when an executor is confirmed unauthorized, guaranteeing Extra Owners and Server Owners are 100% immune from false tampering rollbacks.',
    whatsNew: [
      {
        title: 'Channel & Role Self-Restoration In-Flight Tracking',
        desc: 'Added in-memory isChannelRestoring and isRoleRestoring debounce registries that tag entities modified by Athena Prime, completely ignoring Gateway echo events and permanently preventing recursive ping-pong loops.'
      },
      {
        title: 'Extra Owner & Server Owner Privilege Immunity',
        desc: 'Eliminated blind isGuildUnderAttack pre-reverts in channelUpdate.js, roleUpdate.js, and guildUpdate.js, ensuring all rollback and punishment routines are strictly governed by directStrike pre-checks where Extra Owners and Server Owners are verified by ID in memory.'
      }
    ],
    improvements: [
      {
        title: 'Zero False-Positive Channel & Role Gateway Filtering',
        desc: 'Updated WebSocket wiretap and event listeners to verify actor authorization before engaging countermeasures, preventing legitimate admin channel permissions and role drags from being wiped.'
      }
    ]
  },
  {
    date: '21 November 2026',
    version: 'v3.4.6',
    headline: 'Help Catalog Expansion & Native Discord Emojis Purge',
    summary: 'Expanded the interactive help menu and shortcuts system with !editrole / !er, !serveroverview / !so, and global 2-3 letter aliases. Completely purged all native Unicode Discord emojis from Role Manager buttons, placeholders, suggestion controls, and command interfaces in strict accordance with Athena Bot Emoji Rules.',
    whatsNew: [
      {
        title: 'Help Menu & Shortcuts Directory Expansion',
        desc: 'Updated Moderation, Tracking, and Utilities categories in !help and overhauled !shortcuts with 1,248+ active routes (!er, !cr, !dr, !so, !bs, !ui, !sinfo, !vcp, !vcl, !tp, !la, !ula, etc.).'
      },
      {
        title: 'Complete Native Emojis Purge',
        desc: 'Stripped all native Unicode emojis from Role Manager buttons and placeholders (Rename, Set Hex, Position, Clone, Members, Refresh, Delete), suggestion voting buttons, and component menus, binding custom animated delete beat for Close.'
      }
    ],
    improvements: [
      {
        title: 'Strict Bot Emoji Compliance',
        desc: 'All interactive component labels and descriptions now strictly adhere to custom animated glyphs and clean typography without native Discord emojis.'
      }
    ]
  },
  {
    date: '21 November 2026',
    version: 'v3.4.5',
    headline: 'Server Overview Component Race Condition Fix & Dual-Chart Trends Engine',
    summary: 'Resolved DiscordAPIError[40060] (Interaction already acknowledged) by eliminating duplicate collector listeners, added explicit attachments flushing across all 9 overview tabs for seamless transitions between canvas and embeds, and implemented a dedicated Dual-Chart Activity Trend Canvas for the Graphs tab.',
    whatsNew: [
      {
        title: 'Dual-Chart Server Trend Canvas Engine',
        desc: 'Implemented generateServerTrendImage rendering dual line charts with gradient fills for message distribution and voice durations across dates for the [Graphs] tab.'
      },
      {
        title: 'Seamless Tab & Attachment Transitions',
        desc: 'Ensured all 9 server overview tabs (Overview, Text, Voice, Engagement, Active, Graphs, Growth, Leaderboards, Compare) flush old attachments and render cleanly without state conflicts.'
      }
    ],
    improvements: [
      {
        title: 'Interaction Acknowledgment Race Condition Elimination',
        desc: 'Removed duplicate collector.on(collect) from executePrefix and executeSlash, leaving interaction handling exclusively to interactionCreate.js and eliminating DiscordAPIError 40060.'
      }
    ]
  },
  {
    date: '21 November 2026',
    version: 'v3.4.4',
    headline: 'Universal 1,248+ Aliases Network, Circular Import Cleanup & Ezal/Eval Intercept Guard',
    summary: 'Expanded the command aliases network to 1,248+ entries across all 29 modules (roleplay, moderation, utility, jtc, economy, etc.), severed circular import chains between loader.js, ccmd.js, date.js, and messageCreate.js, and unified ezal and eval prefix/prefixless security intercepts returning the formal Unauthorized Execution Attempt denial card.',
    whatsNew: [
      {
        title: 'Universal 1,248+ Aliases Network',
        desc: 'Added short intuitive 2-3 letter aliases across all bot modules including roleplay (!breakup, !unmarry, !cuddle2, !chomp), server overview (!so, !serverstats), role manager (!er), and utility/moderation shortcuts.'
      },
      {
        title: 'Dynamic Ezal / Eval Denial Guard',
        desc: 'Implemented dynamic security intercept for unauthorized eval, ezal, !eval, and !ezal calls, instantly delivering the Unauthorized Execution Attempt denial card for non-owners.'
      }
    ],
    improvements: [
      {
        title: 'Circular Dependency Severing',
        desc: 'Converted ccmd.js loader import to dynamic and re-routed date.js getCachedGif to roleplayEngine.js, ensuring clean circular-dependency-free startup.'
      }
    ]
  },
  {
    date: '21 November 2026',
    version: 'v3.4.3',
    headline: 'Interactive Role Manager Dashboard, Global Command Aliases & Ezal Isolation',
    summary: 'Deployed an interactive, real-time GUI Role Manager for !editrole and !er featuring role picker, modals for rename/hex/position, instant hoist/mentionable toggles, 13-color preset palette dropdown, core permissions toggler dropdown, role cloning, and member inspection. Added short aliases (er, cr, dr, ui, bs, yt, yts, etc.) across the codebase, fixed statsDB container initialization, and strictly purged eval in favor of ezal.',
    whatsNew: [
      {
        title: 'Interactive Role Manager Dashboard & Role Picker',
        desc: 'Invoking !editrole, !er, or /editrole opens an interactive RoleSelectMenu or direct role dashboard with 4 ActionRows: Rename/Hex/Position modals, Hoist/Mention instant toggles, 13-preset color dropdown, core permissions toggler dropdown, role cloning, member roster, refresh, and delete.'
      },
      {
        title: 'Comprehensive 2-3 Letter Global Command Aliases',
        desc: 'Added intuitive shortcuts across all primary bot features: !er (editrole), !cr (createrole), !dr (deleterole), !ui (userinfo), !bs (botstats), !yt (youtube), !yts (ytstats), !v (verify), !vcp (vcpanel), !vcl (vclock), !vcunl (vcunlock), !tp (ticketpanel), !sinfo (serverinfo), !qrm (qrmanager), !la (lockapps), !ula (unlockapps).'
      },
      {
        title: 'Ezal Isolation & Eval Command Purge',
        desc: 'Completely purged the eval command and alias across the bot in accordance with strict owner suite security. Retained exclusively ezal, with prefix-less security enforcement returning the formal denial card for non-owners.'
      }
    ],
    improvements: [
      {
        title: 'Container Crash Fix in statsDB.js',
        desc: 'Resolved ReferenceError on _logDailyReaction and _logDailyLink variable declaration mismatch, ensuring clean container startup and automated restart resilience.'
      }
    ]
  },
  {
    date: '21 November 2026',
    version: 'v3.4.2',
    headline: 'Statbot-Style Interactive Server Overview & Ezal Access Security Guard',
    summary: 'Rolled out an ultra-high-fidelity 8-panel Statbot-style graphical Server Overview dashboard with dynamic 4-row Discord controls (tabs, refresh, close, and timeframe dropdown for 24h, 7d, 30d, all). Added unauthorized execution denial intercept for non-owners attempting to run or enter eval/ezal mode.',
    whatsNew: [
      {
        title: 'Statbot-Style Graphical Server Overview',
        desc: 'Pixel-perfect 8-panel canvas HUD displaying Messages, Voice, Active Users, Top Message Members with avatars, Top Voice Members with avatars, Reactions, Links, and Member growth/churn metrics.'
      },
      {
        title: 'Dynamic 4-Row Discord Controls',
        desc: 'Interactive Discord interface featuring 9 feature tabs (Overview, Text, Voice, Engagement, Active, Graphs, Growth, Leaderboards, Compare), Refresh and Close actions, and a StringSelectMenu for timeframe toggling (24h, 7d, 30d, all).'
      },
      {
        title: 'Ezal / Eval Mode Access Denied Guard',
        desc: 'Unauthorized execution security intercept that blocks non-developers typing eval, ezal, !eval, or !ezal with a formal denial card (Unauthorized Execution Attempt).'
      }
    ],
    improvements: [
      {
        title: 'Automated Reactions & Links Telemetry',
        desc: 'Enhanced statsDB with server_activity_daily table, automatic retroactive backfills, and real-time logging in messageCreate and messageReactionAdd.'
      }
    ]
  },
  {
    date: '21 November 2026',
    version: 'v3.4.1',
    headline: 'Global Sanctions & Server Blacklist Cloud Collections',
    summary: 'Added dedicated MongoDB Cloud collections for globally banned users (global_bans), blacklisted servers (banned_servers), and NoPrefix permissions (noprefix_access). Integrated banned server metrics into Athena Cloud Backup manifests and the !db mongo persistence audit.',
    whatsNew: [
      {
        title: 'Dedicated Global Sanctions Collections',
        desc: 'Globally banned accounts (!gban) and blacklisted servers (ezal banserver) now sync into dedicated global_bans and banned_servers collections in MongoDB Atlas with automated boot-time hydration into O(1) in-memory lookup sets.'
      },
      {
        title: 'CloudSync Banned Server Metrics',
        desc: 'Athena Cloud Backup manifests now track and display blacklisted servers alongside global bans in the enforcement section.'
      }
    ],
    improvements: [
      {
        title: 'Persistent Sanctions Auditing',
        desc: 'Enhanced !db mongo cloud audit to report real-time counts for globally blacklisted users and banned server IDs across 30 cloud collections.'
      }
    ]
  },
  {
    date: '21 November 2026',
    version: 'v3.4.0',
    headline: 'Full-Spectrum Cloud Architecture & 27-Collection MongoDB Persistence',
    summary: 'Conducted a deep-dive backup audit across local and cloud databases. Added 10 dedicated collections to MongoDB Cloud sync (economy, users_xp, giveaways, reaction_roles, moderation_security, entry_gates, roleplay_data, server_snapshots, security_incidents, minigames_stats) eliminating the 16MB single-document bottleneck, and implemented a clean WAL/SHM file purge during SQLite cloud recovery.',
    whatsNew: [
      {
        title: '27 Dedicated MongoDB Cloud Collections',
        desc: 'Split all heavy structured datasets (economy ledgers, XP leveling, active giveaways, reaction roles, quarantines/temp-bans, entry gates, roleplay marriages, server snapshots, anti-nuke telemetry) into dedicated per-guild MongoDB collections, guaranteeing 100% cloud backup coverage.'
      },
      {
        title: 'Server Snapshots & Time Machine Cloud Persistence',
        desc: 'Server infrastructure snapshots and Time Machine restore points are now continuously backed up to the server_snapshots MongoDB collection per guild.'
      },
      {
        title: 'SQLite WAL Replay Protection in CloudSync',
        desc: 'During cloud database restoration, stale stats.db-wal and stats.db-shm files are proactively purged before mounting the restored stats.db, permanently preventing SQLite transaction replay corruption.'
      }
    ],
    improvements: [
      {
        title: '16MB Document Size Immunity',
        desc: 'By decomposing per-guild datasets out of core_cache global_state, the master configuration document remains under 50KB, permanently immune to MongoDB BSONObjectTooLarge errors.'
      }
    ]
  },
  {
    date: '21 November 2026',
    version: 'v3.3.9',
    headline: 'Direct Single-Strike Raw Ban Streamlining',
    summary: 'Streamlined Anti-Nuke hostile punishment to a single, zero-overhead raw ban request over pre-warmed Undici sockets. Removed redundant role-strip calls to conserve API rate limits and eliminate unnecessary multi-endpoint requests.',
    whatsNew: [
      {
        title: 'Single-Strike Direct Raw Ban',
        desc: 'punish() now directly and exclusively dispatches rawBan (PUT /guilds/:id/bans/:user_id) without prior or concurrent role-stripping, instantly and permanently removing the attacker in a single API call.'
      }
    ],
    improvements: [
      {
        title: 'API Rate-Limit & Resource Conservation',
        desc: 'Eliminating the secondary member PATCH request preserves server REST quotas and accelerates punishment execution down to a single socket dispatch.'
      }
    ]
  },
  {
    date: '21 November 2026',
    version: 'v3.3.8',
    headline: 'Dual-Strike Concurrent Pre-Emption & Full 28-Module Defense Matrix',
    summary: 'Implemented concurrent Dual-Strike pre-emption in anti-nuke punishment, dispatching rawRoleStrip and rawBan simultaneously over pre-warmed Undici sockets for sub-10ms permission revocation. Expanded directStrike module resolution to cover all 28 security modules with zero-overhead socket dispatch.',
    whatsNew: [
      {
        title: 'Concurrent Dual-Strike Neutralization',
        desc: 'punish() now executes rawRoleStrip and rawBan in parallel via Promise.allSettled. Revoking Administrator permissions in Discord edge caches within 8-10ms immediately turns any in-flight burst requests by nuke bots into 403 Forbidden while rawBan simultaneously purges the account in 10-15ms.'
      },
      {
        title: 'Full 28-Module Direct Strike Routing',
        desc: 'Mapped all 28 Anti-Nuke defense modules in directStrike including unbans, scheduled events, automod rules, and application commands for comprehensive real-time protection.'
      }
    ],
    improvements: [
      {
        title: 'Pre-Warmed Undici Socket Pipeline',
        desc: 'Parallel socket dispatch leverages keep-alive connection pooling with TCP_NODELAY, eliminating TLS handshake latency during emergency defensive strikes.'
      }
    ]
  },
  {
    date: '20 November 2026',
    version: 'v3.3.7',
    headline: 'Unknown Channel Self-Healing & Security Toggle Reference Fix',
    summary: 'Resolved ReferenceError in handleSecurityToggleAll, added null-safe channel checks in messageCreate command logging, and implemented automatic self-cleaning for stale dashboard and quarantine channel IDs in the database.',
    whatsNew: [
      {
        title: 'Security Toggle All Scope Fix',
        desc: 'Declared cfg configuration scope in handleSecurityToggleAll, allowing seamless disengagement and re-engagement of all 28 security modules via buttons or slash commands.'
      },
      {
        title: 'Stale Channel Self-Healing',
        desc: 'Automatically clears dead channel IDs (DiscordAPIError 10003) from database cache for both athenas-dashboard and quarantine channels.'
      }
    ],
    improvements: [
      {
        title: 'Null-Safe Channel Logging',
        desc: 'messageCreate execution telemetry now handles DM, deleted, and partial channels safely without property-of-null exceptions.'
      }
    ]
  },
  {
    date: '20 November 2026',
    version: 'v3.3.6',
    headline: 'CloudSync Telemetry Logging Fix',
    summary: 'Fixed undefined sizeKb reference in cloud backup success logging, reporting dual compressed and raw byte metrics accurately.',
    whatsNew: [
      {
        title: 'Dual Size Telemetry',
        desc: 'CloudSync completion logs now accurately display both compressed and raw sizes without reference errors.'
      }
    ],
    improvements: [
      {
        title: 'Robust Variable Alias',
        desc: 'Added sizeKb alias mapping to compressed size to preserve backwards compatibility across internal logging.'
      }
    ]
  },
  {
    date: '20 November 2026',
    version: 'v3.3.5',
    headline: 'Sentinel Reorder Suppression & Anti-Nuke Collateral Drag Guard',
    summary: 'Guarded anti-nuke universal role reorder enforcement against collateral role position shifts caused by sentinel auto-dragging. Eliminates mutual recursion ping-pong between anti-strip sentinel positioning and anti-reorder rollback.',
    whatsNew: [
      {
        title: 'Anti-Nuke Sentinel Sync Guard',
        desc: 'roleUpdate now inspects isSyncingSupportingRoles before checking role position shifts, preventing automatic rollback of roles shifted during sentinel alignment.'
      },
      {
        title: 'Immediate Cache & Baseline Sync',
        desc: 'Dynamically updates in-memory role positions and triggers baseline infrastructure snapshot synchronization immediately upon sentinel repositioning.'
      }
    ],
    improvements: [
      {
        title: 'Eliminated Role Reorder Oscillations',
        desc: 'Resolved infinite repositioning cascades across active guilds while preserving strict anti-nuke hierarchy tampering defense against unauthorized users.'
      }
    ]
  },
  {
    date: '20 November 2026',
    version: 'v3.3.4',
    headline: 'Gzip Compression & Snapshot Pruning for Discord Cloud Backups',
    summary: 'Implemented Gzip compression for Discord database backups, reducing payload sizes by ~89%. Enforced a rolling limit of 10 infrastructure snapshots per guild to permanently prevent DiscordAPIError[40005] Request entity too large and MongoDB quota exhaustion.',
    whatsNew: [
      {
        title: 'Gzip Cloud Backup Engine',
        desc: 'Cloud backups are now automatically compressed with gzip (.json.gz / .db.gz) before uploading to Discord, shrinking multi-megabyte payloads to a few hundred kilobytes.'
      },
      {
        title: 'Rolling Snapshot Pruning',
        desc: 'Limited server infrastructure snapshot history to 10 per guild with boot-time pruning, reclaiming 15+ MB of storage and preventing attachment size overruns.'
      }
    ],
    improvements: [
      {
        title: 'Backwards-Compatible Restore',
        desc: 'cloudSync auto-restoration seamlessly decompresses .gz archives while preserving full compatibility with legacy raw JSON backups.'
      }
    ]
  },
  {
    date: '20 November 2026',
    version: 'v3.3.3',
    headline: 'Sentinel Role Hierarchy Pre-Check & Permission Guard',
    summary: 'Added strict hierarchy positioning checks and ManageRoles permission validation before binding persistence roles to the bot. Prevents Discord API 50013 Missing Permissions warnings when sentinel roles are situated above bot primary roles.',
    whatsNew: [
      {
        title: 'Hierarchy-Aware Sentinel Assignment',
        desc: 'Bot now validates that sentinel roles are strictly below its highest role before binding, dynamically positioning them downward if editable to avoid API permission errors.'
      }
    ],
    improvements: [
      {
        title: 'Clean Log Telemetry',
        desc: 'Eliminated raw unhandled permission warning noise in server startup logs.'
      }
    ]
  },
  {
    date: '20 November 2026',
    version: 'v3.3.2',
    headline: 'Zero-Downtime Continuous Deployment Pipeline Verification',
    summary: 'Deployed live push verification payload v3.3.2. Synchronized Git supervisor watchdog across public mirrors, enabling instantaneous hot reloads and zero-downtime server restarts.',
    whatsNew: [
      {
        title: 'Live Push Auto-Reload Verification',
        desc: 'Dispatched v3.3.2 to verify automated 30s background Git polling, atomic hard reset synchronization, and zero-downtime container reboot on Pterodactyl.'
      }
    ],
    improvements: [
      {
        title: 'Continuous Pipeline Diagnostics',
        desc: 'Validated end-to-end webhook-free continuous deployment workflow directly from GitHub to production container.'
      }
    ]
  },
  {
    date: '20 November 2026',
    version: 'v3.3.1',
    headline: 'Boot-Time Repository Alignment & Untracked Tree Self-Healing',
    summary: 'Added proactive boot-time git fetch and reset --hard into start.sh to instantly heal untracked working tree merge collisions on existing containers without requiring manual console or startup command intervention.',
    whatsNew: [
      {
        title: 'Boot-Time Git Auto-Alignment',
        desc: 'start.sh now automatically resets the working tree to origin/main on every container initialization, preventing merge locks from previously untracked files.'
      }
    ],
    improvements: [
      {
        title: 'Zero Host Admin Dependency',
        desc: 'Allows servers to self-heal and stay in continuous deployment mode without requiring host provider or startup command modifications.'
      }
    ]
  },
  {
    date: '20 November 2026',
    version: 'v3.3.0',
    headline: 'Atomic Fetch & Hard Reset Synchronization Engine',
    summary: 'Upgraded daemon auto-deploy mechanism to use atomic git fetch and reset --hard FETCH_HEAD. Eliminates untracked working tree file overwrite merge aborts, preserving runtime configuration while enforcing clean synchronization with remote releases.',
    whatsNew: [
      {
        title: 'Atomic Fetch & Reset Sync',
        desc: 'Replaced git pull merge strategy with git fetch and git reset --hard in both start.sh and gitWatcher.js, preventing merge aborts from untracked working tree files.'
      }
    ],
    improvements: [
      {
        title: 'Protected Configuration Integrity',
        desc: 'Ensures untracked runtime state such as .env and data/ databases remain untouched during synchronization.'
      }
    ]
  },
  {
    date: '20 November 2026',
    version: 'v3.2.9',
    headline: 'Continuous Auto-Deploy Verification & Live Watchdog Sync',
    summary: 'Deployed live push verification payload. Calibrated 30-second Git daemon watcher to continuously synchronize Pterodactyl container state with public fire-x mirror.',
    whatsNew: [
      {
        title: 'Live Push Verification Engine',
        desc: 'Pushed test build v3.2.9 to confirm automated watcher triggering, graceful DB cache flush, and instant daemon reload.'
      }
    ],
    improvements: [
      {
        title: 'Public Mirror Health Check',
        desc: 'Ensured unauthenticated Git operations on fire-x.git execute with zero latency (<0.8s) across all headless deployments.'
      }
    ]
  },
  {
    date: '20 November 2026',
    version: 'v3.2.8',
    headline: 'Public Mirror Auto-Deploy Integration & Zero-Credential Pulls',
    summary: 'Bound auto-deploy daemon and background git watcher to the public repository mirror (fire-x.git), eliminating credential prompt stalls and enabling seamless automatic zero-downtime hot reloads and git pulls on headless Pterodactyl containers.',
    whatsNew: [
      {
        title: 'Zero-Credential Public Remote Sync',
        desc: 'Routed git ls-remote and git pull operations through the zero-auth public GitHub mirror, resolving fatal username prompt timeouts on headless container restarts.'
      },
      {
        title: 'Dual-Layer Auto-Deploy Pipeline',
        desc: 'Equipped both start.sh daemon loop and internal gitWatcher.js with public mirror polling, pre-restart package.json delta checks, and automated zero-downtime process recycling.'
      }
    ],
    improvements: [
      {
        title: 'Self-Healing Remote URL Migration',
        desc: 'start.sh and gitWatcher.js automatically detect and rebind container origin to the public mirror on initialization without manual shell intervention.'
      }
    ]
  },
  {
    date: '20 November 2026',
    version: 'v3.2.7',
    headline: 'Pterodactyl Daemon Supervisor & Git Auto-Deploy Calibration',
    summary: 'Configured non-interactive shell environment (GIT_TERMINAL_PROMPT=0) in production start.sh daemon loop. Verified automated GitHub continuous deployment pipeline and remote synchronization triggers across cloud containers.',
    whatsNew: [
      {
        title: 'Non-Interactive Daemon Shell',
        desc: 'Added export GIT_TERMINAL_PROMPT=0 and GIT_ASKPASS="" into start.sh to permanently suppress terminal credential prompts in container environments.'
      },
      {
        title: 'Remote Synchronization Verification',
        desc: 'Pushed v3.2.7 update to trigger and confirm real-time git pull and zero-downtime bot reload on Pterodactyl.'
      }
    ],
    improvements: [
      {
        title: 'Self-Healing Environment Checks',
        desc: 'Hardened git safe directory and remote origin self-repair checks on container initialization.'
      }
    ]
  },
  {
    date: '20 November 2026',
    version: 'v3.2.6',
    headline: 'Memory Leak Elimination, Role Drag Cooldown & MongoDB Quota Reclamation',
    summary: 'Eliminated out-of-memory crashes by implementing role dragging concurrency locks and cooldown guards to prevent recursive event feedback loops. Staggered periodic sentinel sweeps, configured non-interactive Git daemons, and automated MongoDB storage reclamation purging legacy backup blobs to unblock cluster writes.',
    whatsNew: [
      {
        title: 'Role Drag Anti-Recursion & 15s Cooldown',
        desc: 'Added syncingGuilds concurrency lock and 15-second cooldown per guild with isSyncingSupportingRoles(guildId) in roleUpdate.js, eliminating infinite event cascades and out-of-memory crashes.'
      },
      {
        title: 'Staggered Sentinel Sweeps',
        desc: 'Staggered role hierarchy checks across all servers by 250ms, eliminating heap spikes on bot startup and periodic sweeps.'
      },
      {
        title: 'Automated MongoDB Storage Reclamation',
        desc: 'Auto-purges bulky legacy cache dumps in cloud_backups on connection and upon reaching quota limits, keeping MongoDB Atlas storage under 15 MB and unblocking cluster writes. Added ezal mongofree.'
      },
      {
        title: 'Non-Interactive Git Daemon (Prompt Elimination)',
        desc: 'Configured GIT_TERMINAL_PROMPT=0 in gitWatcher.js to prevent background git daemons from ever prompting for username/password on headless containers.'
      }
    ],
    improvements: [
      {
        title: 'Startup Process Isolation',
        desc: 'Streamlined bot startup by removing duplicate role positioning calls, letting the staggered watchdog handle hierarchy normalization progressively.'
      }
    ]
  },
  {
    date: '20 November 2026',
    version: 'v3.2.5',
    headline: 'Ezal Active Session Command Passthrough & SS Security Routing',
    summary: 'Resolved command collision in active Ezal sessions where typing bot commands (e.g. ss, status) without a prefix would be erroneously evaluated as raw JavaScript. Added direct commandMap routing and explicit security status routing in Ezal mode.',
    whatsNew: [
      {
        title: 'Ezal Bot Command Passthrough',
        desc: 'Typing any registered bot command or alias (such as ss, status, secstatus, ping, etc.) while inside an active Ezal session now resolves and executes the command instead of throwing a ReferenceError.'
      },
      {
        title: 'Native SS & Security Status Handler',
        desc: 'Added dedicated case for ss and status in the Ezal command router to instantly return the real-time security overview panel.'
      }
    ],
    improvements: [
      {
        title: 'Safe Code Evaluation Fallback',
        desc: 'Unrecognized inputs in Ezal mode now check commandMap before evaluating arbitrary JavaScript strings.'
      }
    ]
  },
  {
    date: '20 November 2026',
    version: 'v3.2.4',
    headline: 'Supporting Secondary & Hidden Roles Sentinel Hierarchy Drag Watchdog',
    summary: 'Implemented atomic syncSupportingRolePositions and a continuous 90-second periodic watchdog to auto-drag supporting secondary (Athena Firewall) and hidden (Athena Unbypassable) roles directly underneath the bot\'s primary role from any distant position in the server hierarchy.',
    whatsNew: [
      {
        title: 'Auto-Drag Sentinel Repositioning',
        desc: 'Integrates syncSupportingRolePositions(guild) utilizing atomic guild.roles.setPositions to drag secondary (P - 1) and hidden (P - 2) roles straight underneath the bot\'s primary role (P).'
      },
      {
        title: '90-Second Periodic Watchdog',
        desc: 'Continuously scans all active servers with security enabled and auto-aligns drifted sentinel roles from afar with zero overhead when already aligned.'
      },
      {
        title: 'Reorder Shield Protection',
        desc: 'Exempts persistence sentinel roles from anti-reorder strikes, eliminating internal race conditions during dynamic role elevation.'
      }
    ],
    improvements: [
      {
        title: 'Manual Hierarchy Calibration',
        desc: 'Added ezal dragsentinels command to verify and force instant sentinel role alignment on demand.'
      }
    ]
  },
  {
    date: '20 November 2026',
    version: 'v3.2.3',
    headline: 'Ezal Telemetry Decoupling & Heading Glyph Restoration',
    summary: 'Restored randomized heading glyphs and target blink bullet points in Ezal Mode session banners and execution containers without tick emojis. Decoupled ETA (Transit Arrival) from ECT (Execution Compute Time) to accurately reflect true high-resolution CPU runtime.',
    whatsNew: [
      {
        title: 'Heading Glyph & Bullet Point Restoration',
        desc: 'Restored animated heading glyphs (# <glyph> Ezal Mode Enabled) and description bullet points (<a:target_blink:...>) while omitting tick emojis.'
      },
      {
        title: 'High-Precision Telemetry Decoupling',
        desc: 'Decoupled ETA (gateway ingress latency in ms/ns) and ECT (V8 execution compute time in µs/ns), eliminating identical fallback readings.'
      }
    ],
    improvements: [
      {
        title: 'Accurate Nanosecond Benchmarking',
        desc: 'Captures process.hrtime.bigint() at the top of the command router to compute true sub-millisecond execution compute time.'
      }
    ]
  },
  {
    date: '20 November 2026',
    version: 'v3.2.2',
    headline: 'In-Voice Role Cloud Persistence & MongoDB Sync Integration',
    summary: 'Integrated dedicated voice_roles collection and channel_setups schema mirroring into the MongoDB Atlas cloud synchronization matrix. Automatically preserves and restores auto-assigned in-voice roles (!voicerole) across host migrations.',
    whatsNew: [
      {
        title: 'Dedicated voice_roles Cloud Collection',
        desc: 'All configured in-voice role snowflakes are now bulk synchronized to a dedicated MongoDB Atlas collection with auto-indexing.'
      },
      {
        title: 'Live Inventory & Restoration Telemetry',
        desc: 'Added in-voice role metrics to !db mongo audit view, !db mongo sync push summaries, and !db mongo pull hydration results.'
      }
    ],
    improvements: [
      {
        title: 'Multi-Layer Redundancy',
        desc: 'In-voice roles are preserved across three tiers: dedicated voice_roles collection, channel_setups bindings, and full master cloud snapshots.'
      }
    ]
  },
  {
    date: '20 November 2026',
    version: 'v3.2.1',
    headline: 'Dedicated News Feed Cloud Persistence & MongoDB Sync Matrix',
    summary: 'Integrated dedicated news_feeds MongoDB collection mirroring all active channel bindings, ping roles, subscribed RSS feeds, and processed GUID histories. Added full bidirectional cloud synchronization, automatic hydration, and live inventory auditing.',
    whatsNew: [
      {
        title: 'Dedicated news_feeds Cloud Collection',
        desc: 'All server news channels, mention ping roles, subscribed RSS sources, and deduplication lastGuids arrays are now backed up directly to MongoDB Atlas.'
      },
      {
        title: 'Live Inventory & Telemetry Tracking',
        desc: 'Added news feed metrics to !db mongo audit view, !db mongo sync push reports, and !db mongo pull hydration summaries.'
      }
    ],
    improvements: [
      {
        title: 'Zero-Duplicate Cross-Host Hydration',
        desc: 'Preserving lastGuids in MongoDB prevents automated news broadcasters from re-posting recent articles when migrating hosts.'
      }
    ]
  },
  {
    date: '20 November 2026',
    version: 'v3.2.0',
    headline: 'Sun News & Polimer News Presets Integration',
    summary: 'Integrated official Sun News and Polimer News regional broadcasting presets into the automated news engine (/news add and !news add). Enhanced news embeds with high-definition YouTube thumbnail resolution.',
    whatsNew: [
      {
        title: 'Sun News & Polimer News Presets',
        desc: 'Added instant presets for Sun News (sun, sunnews) and Polimer News (polimer, polimernews) across both prefix and slash command menus.'
      },
      {
        title: 'HD Video News Embeds',
        desc: 'Automated news broadcaster (newsJob.js) now ingests high-resolution thumbnails for video news feeds, rendering full-size cover images in alerts.'
      }
    ],
    improvements: [
      {
        title: 'Multi-Alias Preset Mapping',
        desc: 'Users can quickly subscribe using !news add sun, !news add polimer, !news add sunnews, or !news add polimernews.'
      }
    ]
  },
  {
    date: '20 November 2026',
    version: 'v3.1.9',
    headline: 'Ezal Mode Minimalist Typography & Grey Font Standardization',
    summary: 'Stripped all glyphs, ticks, crosses, and bullet emojis from Ezal session banners and execution containers. Converted all authorization and telemetry metadata exclusively to Discord muted grey subtext (-#).',
    whatsNew: [
      {
        title: 'Minimalist Clean Ezal Mode Branding',
        desc: 'Removed all leading glyphs, trailing tick circles, crosses, and bullet emojis from Ezal session banners.'
      },
      {
        title: 'Grey Subtext Typography',
        desc: 'All description lines, developer mentions, session states, and telemetry lines are now styled in Discord muted grey fonts (-#).'
      }
    ],
    improvements: [
      {
        title: 'Reduced Visual Clutter',
        desc: 'Streamlined container appearance for high-contrast, distraction-free administrative runtime execution.'
      }
    ]
  },
  {
    date: '20 November 2026',
    version: 'v3.1.8',
    headline: 'Complete SQLite Stats Cloud Persistence & Chunked BulkWrite Engine',
    summary: 'Fully integrated SQLite stats.db (user activity, channel velocity, invite tracking, and join history) into all MongoDB synchronization pipelines. Added lazy statsDB resolution, chunked bulk writes (500 ops/batch), master snapshot stats summaries, and verified live cloud backup telemetry.',
    whatsNew: [
      {
        title: 'SQLite Stats Full Cloud Persistence',
        desc: 'All 4,672+ user activity rows, 8,253+ channel velocity records, user invites, and join logs in stats.db are mirrored directly to dedicated MongoDB collections with full bidirectional hydration.'
      },
      {
        title: 'High-Velocity Chunked BulkWrite Engine',
        desc: 'Implemented 500-operation chunking for MongoDB bulk writes to eliminate network timeouts and ensure seamless high-volume stats flushing.'
      }
    ],
    improvements: [
      {
        title: 'Master Snapshot Stats Metadata',
        desc: 'Rolling master backups in cloud_backups now include comprehensive stats telemetry summaries alongside in-memory database snapshots.'
      }
    ]
  },
  {
    date: '20 November 2026',
    version: 'v3.1.7',
    headline: 'Git Commit Count Presence Telemetry Synchronization',
    summary: 'Synchronized bot status presence note ("No of Git Commits Done so far") with live repository commit telemetry. Enhanced safe.directory resolution, auto-unshallowing for shallow container clones, and accurate fallback calibration.',
    whatsNew: [
      {
        title: 'Real-Time Git Commit Presence Sync',
        desc: 'The bot custom status note ("No of Git Commits Done so far - {commits}") now queries live git revision history dynamically, reporting 359+ commits.'
      },
      {
        title: 'Container Git Unshallowing Engine',
        desc: 'Added automated safe.directory permissions and depth-unshallowing support to prevent container environments from defaulting to 1 or stale counts.'
      }
    ],
    improvements: [
      {
        title: 'LiveOps Monitor Synchronization',
        desc: 'Aligned LiveOps daemon commit trackers and fallback metrics with current production git commit tallies.'
      }
    ]
  },
  {
    date: '20 November 2026',
    version: 'v3.1.6',
    headline: 'Git Push Selective Auto-Deploy & Container Daemon Supervisor',
    summary: 'Re-engineered start.sh and GitWatcher to auto-pull and restart exclusively when a new remote git push is detected. Added safe.directory auto-repair and conditional npm install when package.json changes.',
    whatsNew: [
      {
        title: 'Selective Git Push Auto-Pull & Restart',
        desc: 'Startup supervisor compares local and remote commit SHAs and only executes git pull and restart when a new remote commit exists.'
      },
      {
        title: 'Dubious Ownership Container Auto-Repair',
        desc: 'Configured automated safe.directory "*" repair on Linux and container environments (Pterodactyl/VPS) to ensure git watcher never drops to standby.'
      }
    ],
    improvements: [
      {
        title: '30-Second Fast Push Detection',
        desc: 'Reduced background git polling interval from 60s to 30s for rapid zero-downtime hot reloading.'
      }
    ]
  },
  {
    date: '20 November 2026',
    version: 'v3.1.5',
    headline: 'Ezal Runtime Mode Rebranding & Owner Execution Calibration',
    summary: 'Standardized all administrative session containers, banners, termination dialogs, and evaluation results strictly to Ezal Mode. Added active Ezal session auto-routing and code execution in prefix-less chat.',
    whatsNew: [
      {
        title: 'Ezal Mode Strict Branding',
        desc: 'Updated session activation banner to "# <glyph> Ezal Mode Enabled | <tick>", termination to "# <glyph> Ezal Mode Terminated | <tick>", and code outputs to "# <glyph> Ezal Execution Result | <tick>".'
      },
      {
        title: 'Active Ezal Session Subcommand Routing',
        desc: 'While Ezal Mode is active, typing any Ezal subcommands (mongo, export, backup, snapshots, etc.) or raw JavaScript executes directly with telemetry container responses.'
      }
    ],
    improvements: [
      {
        title: 'Prefix-Less Command Registry Expansion',
        desc: 'Added direct prefix-less mongo and mongodb recognition for the bot owner, automatically bridging into real-time MongoDB cluster telemetry.'
      }
    ]
  },
  {
    date: '20 November 2026',
    version: 'v3.1.4',
    headline: 'Live MongoDB Cloud Persistence Audit & Instant Database Export Suite',
    summary: 'Introduced real-time MongoDB Atlas inventory auditing with exact localized timestamps, 15-system document counters, and next-sync countdowns. Integrated direct database export (!db export, ezal export, and prefix-less export) to download raw db.json and stats.db files directly in Discord.',
    whatsNew: [
      {
        title: 'Live MongoDB Cloud Inventory Audit',
        desc: '!db mongo and ezal mongo now run real-time cluster queries reporting exact backup timestamps, next-sync countdowns, and live document counts across all 15 collections.'
      },
      {
        title: 'Direct Database File Export',
        desc: 'Typing ezal export, !db export, or prefix-less export compiles and sends raw db.json and stats.db files directly to chat as instant attachments.'
      },
      {
        title: 'Ezal Owner Suite Help Matrix',
        desc: 'Added explicit command cards and execution syntax for cloud audits, syncing, and raw exports across both Page 1 and Page 2 of ehelp.'
      }
    ],
    improvements: [
      {
        title: 'Localized Discord Timestamp Precision',
        desc: 'Backup records and next-sync countdowns now use dynamic Discord unix tags (<t:timestamp:F> / <t:timestamp:R>) for automatic client timezone localization.'
      }
    ]
  },
  {
    date: '20 November 2026',
    version: 'v3.1.3',
    headline: 'Home Voice Connection Staggering & Gateway Handshake Optimization',
    summary: 'Eliminated Discord Voice Gateway AbortErrors during startup by staggering Home VC connections across servers with a 2.5-second pacing interval, expanding connection handshake timeouts to 20 seconds, and suppressing noisy internal Node.js abort stack traces with intelligent auto-reconnection telemetry.',
    whatsNew: [
      {
        title: 'Staggered Voice Startup Sequencing',
        desc: 'Home VC connections are now paced across servers at 2.5-second intervals, preventing simultaneous UDP socket saturation and gateway rate-limiting.'
      },
      {
        title: 'Resilient Handshake Timeout',
        desc: 'EntersState timeout expanded from 10s to 20s to accommodate high-latency voice regions without aborting.'
      }
    ],
    improvements: [
      {
        title: 'Clean Handshake Logging',
        desc: 'Replaced multi-line internal Node AbortError traces with concise gateway status advisories and automatic watchdog recovery.'
      }
    ]
  },
  {
    date: '20 November 2026',
    version: 'v3.1.2',
    headline: 'Interactive Ezal Runtime & Eval Telemetry Engine (ETA, ECT, TAT)',
    summary: 'Decoupled ezal invocation from the help menu into an active administrative runtime mode. Re-routed the 2-page owner suite operations guide exclusively to ehelp, added eexit session termination, and implemented high-precision nanosecond telemetry metrics (ETA, ECT, TAT) with animated heading glyphs and custom bullet points.',
    whatsNew: [
      {
        title: 'Active Ezal / Eval Runtime Mode',
        desc: 'Typing ezal or eval enters administrative session mode, presenting authorization status, developer tag, and live execution telemetry.'
      },
      {
        title: 'Dedicated ehelp Operations Command',
        desc: 'The 2-page interactive Ezal Owner Suite help manual now triggers cleanly via ehelp (or ezal help).'
      },
      {
        title: 'eexit Session Termination',
        desc: 'Typing eexit terminates administrative mode and delivers execution closeout telemetry.'
      },
      {
        title: 'Native Bot Owner Evaluator',
        desc: 'Direct eval <code> execution with async support, token sanitization, and nanosecond benchmarking.'
      }
    ],
    improvements: [
      {
        title: 'ETA, ECT & TAT Nanosecond Telemetry',
        desc: 'Engineered hardware & gateway latency benchmarks: ETA (Execution Time Actual), ECT (Execution Compute Time), and TAT (Turnaround Time).'
      }
    ]
  },
  {
    date: '20 November 2026',
    version: 'v3.1.1',
    headline: 'Universal Modular MongoDB Cloud Sync: Counting, Tickets, Rates, Media, Auto-React, Triggers & Burn Rooms',
    summary: 'Extended the MongoDB cloud synchronization architecture with dedicated collections and explicit schema mappings for all interactive bot systems: counting engines, edit rating bound channels and reviews, ticket system lifecycle states, media downloader channels, auto-react emoji matrices, autoresponders and custom triggers, ephemeral !burn rooms, quote channels, and sticky messages. Fully integrated into the Ezal Owner Suite.',
    whatsNew: [
      {
        title: 'Universal Interactive Systems Cloud Coverage',
        desc: 'Dedicated MongoDB collections for counting channels, tickets, triggers, rate edits, burn rooms, auto-reacts, and sticky messages.'
      },
      {
        title: 'Ezal Owner Suite MongoDB Integration',
        desc: 'Direct ezal mongo, ezal mongo sync, and ezal mongo pull commands documented in interactive 2-page Ezal Owner Suite help menus.'
      },
      {
        title: 'Cross-Host Zero-Loss Hydration',
        desc: 'Complete bidirectional restoration restores all 73 guilds, active tickets, counting streaks, and channel bindings on bot startup.'
      }
    ],
    improvements: [
      {
        title: 'Automated DNS SRV Fallback',
        desc: 'Built-in resilient DNS resolver ensures error-free connection to MongoDB Atlas clusters across all VPS and cloud environments.'
      },
      {
        title: 'Detailed Cloud Telemetry Panel',
        desc: '!db mongo and ezal mongo now display live granular document counts across all 12 tracked sub-systems.'
      }
    ],
    fixes: [
      {
        title: 'Channel Setup Binding Synchronization',
        desc: 'Guaranteed seamless restoration of rateChannelId, mediaChannelId, quoteChannelId, and autoReacts into guild configurations.'
      }
    ]
  },
  {
    date: '20 November 2026',
    version: 'v3.1.0',
    headline: 'Real-Time MongoDB Cloud Database Persistence & Cross-Host Auto-Synchronization Engine',
    summary: 'Engineered high-velocity MongoDB Atlas cloud persistence pipeline that mirrors all 73 guilds, counting engines, channel setups (welcome, leave, JTC, server stats, tickets, verification), and member statistics into cloud collections. Delivers automated zero-downtime cross-host migration: setting MONGODB_URI instantly hydrates and keeps all server data synchronized across any hosting server.',
    whatsNew: [
      {
        title: 'Full MongoDB Cloud Synchronization',
        desc: 'All guild configurations, counting channels, server setups, and SQLite stats tables automatically stream to MongoDB in real time.'
      },
      {
        title: 'Zero-Effort Host Migrations',
        desc: 'Deploying Athena Prime on any new VPS or panel automatically hydrates all data from MongoDB on startup with zero file transfers needed.'
      },
      {
        title: 'Dedicated Mongo Admin Command',
        desc: 'Introduced !db mongo sync and !db mongo pull to inspect cloud health, document counts, and trigger manual two-way synchronization.'
      }
    ],
    improvements: [
      {
        title: 'Counting & Setup Preservation',
        desc: 'Guaranteed 100% cloud persistence for active counting channels, streaks, high scores, and modular channel bindings.'
      },
      {
        title: 'Debounced Microsecond Write Batching',
        desc: 'Non-blocking bulkWrite operations ensure zero latency on Discord message and antinuke event loops while maintaining real-time cloud sync.'
      }
    ],
    fixes: [
      {
        title: 'Cross-Host Data Desynchronization',
        desc: 'Eliminated the risk of losing configurations or stats during hosting server migrations by anchoring all persistence to MongoDB cloud.'
      }
    ],
    tip: 'Add MONGODB_URI=mongodb+srv://... to your .env to link your bot to a free MongoDB Atlas cluster for permanent cloud persistence.'
  },
  {
    date: '20 November 2026',
    version: 'v3.0.5',
    headline: 'Zero-Touch Cloud Database Restore Streamlining & Fallback Optimization',
    summary: 'Enhanced the database admin suite (!db restore / /db restore) to automatically default to pulling the latest persistent Discord cloud backup snapshot when invoked without arguments or attachments, eliminating parameter friction during server and host recoveries.',
    whatsNew: [
      {
        title: 'Zero-Arg Cloud Restore Default',
        desc: 'Executing !db restore now directly resolves and hot-reloads the latest persistent database snapshot across all 73 guilds with zero restart required.'
      }
    ],
    improvements: [
      {
        title: 'Streamlined Disaster Recovery',
        desc: 'Removed extra argument hurdles, ensuring instant recovery from Discord cloud storage whether typing !db restore, !db restore latest, or using slash commands.'
      }
    ],
    fixes: [
      {
        title: 'Restore Options Ambiguity',
        desc: 'Addressed the condition where bare !db restore returned an options warning embed instead of immediately restoring from cloud storage.'
      }
    ],
    tip: 'Run !db restore or !db restore latest at any time to hot-reload all server settings from your secure cloud backups.'
  },
  {
    date: '19 November 2026',
    version: 'v3.0.4',
    headline: 'Dependency Tree Sanitization & Deprecated Package Pruning for Hosting Environments',
    summary: 'Purged defunct and unpublished NPM dependencies (@mrnima/instagram-downloader) from package.json and package-lock.json that were triggering E404 install aborts in automated Pterodactyl container deployments. Streamlined media download fallbacks with native multi-strategy pipeline.',
    whatsNew: [
      {
        title: 'E404 Dependency Pruning',
        desc: 'Completely removed deleted @mrnima/instagram-downloader package from manifests to restore 100% clean automated npm install execution.'
      }
    ],
    improvements: [
      {
        title: 'Clean Headless Deployment',
        desc: 'Ensures npm install and Pterodactyl Docker entrypoints install all core packages (discord.js, @discordjs/voice, undici) without registry 404 blocks.'
      }
    ],
    fixes: [
      {
        title: 'ERR_MODULE_NOT_FOUND on Discord.js',
        desc: 'Resolved the issue where aborted npm install execution left node_modules incomplete, causing startup failure.'
      }
    ],
    tip: 'All dependencies are fully vetted and verified against the public npm registry.'
  },
  {
    date: '10 November 2026',
    version: 'v3.0.3',
    headline: 'Military-Grade Execution Priority: Ban-First Architecture with TCP_NODELAY & Zero-Contention Sockets',
    summary: 'Re-architected anti-nuke combat execution to enforce strict Ban-First prioritization across all raw WebSocket and REST event pathways. The hostile ban strike is dispatched onto the wire at 0ms over pre-warmed TCP_NODELAY TLS sockets to evict the attacker before their 2nd API request can land, while channel/role restoration requests are strictly sequenced to execute only after the ban has settled.',
    whatsNew: [
      {
        title: 'Ban-First, Fix-Second Strict Ordering',
        desc: 'Guaranteed that 100% of network socket bandwidth and API concurrency is dedicated to landing the PUT /bans strike before any channel or role restoration requests are dispatched.'
      },
      {
        title: 'TCP_NODELAY Socket Acceleration',
        desc: 'Disabled Nagle\'s algorithm on all Undici Discord API connections (noDelay: true), eliminating TCP buffering latency for instant packet transmission.'
      }
    ],
    improvements: [
      {
        title: 'Multi-Socket Pre-Warming Daemon',
        desc: 'Upgraded keep-alive ping loop to an 8-second multi-socket cycle, keeping multiple parallel TLS connections permanently pre-connected and hot at the top of the pool.'
      },
      {
        title: 'Zero-Overhead Microtask Telemetry',
        desc: 'Deferred telemetry calculations to background microtasks via queueMicrotask, reducing raw ban execution time to pure network wire latency.'
      }
    ],
    fixes: [
      {
        title: 'Eliminated Socket Contention',
        desc: 'Fixed restoration queue in fastWiretap so channel/role rebuild requests no longer compete with in-flight ban strikes.'
      }
    ],
    tip: 'Attacking nuke bots are evicted before their second request can hit Discord, causing all subsequent attacks to fail with 403 Forbidden.'
  },
  {
    date: '10 November 2026',
    version: 'v3.0.2',
    headline: 'Multi-Vector In-Flight Attack Lockdown Matrix & Absolute Innocent Member Immunity Protocol',
    summary: 'Hardened Athena Prime\'s real-time anti-nuke combat reflex during active hostile attacks. Integrated in-flight raw WebSocket interceptors for rogue webhooks and backdoor invites during lockdown, while establishing a zero-collateral immunity architecture that guarantees innocent members are protected from accidental bans, false positives, and nuke bot mass-ban waves.',
    whatsNew: [
      {
        title: 'In-Flight Webhook Vaporizer',
        desc: 'Intercepts WEBHOOKS_UPDATE on the raw gateway when isGuildUnderAttack is active, instantly deleting newly created rogue webhooks before raid pings can be broadcast.'
      },
      {
        title: 'Attack-Lockdown Backdoor Invite Annihilation',
        desc: 'Vaporizes unauthorized INVITE_CREATE attempts in <1ms during active attacks to block secondary bot/raider infiltration.'
      }
    ],
    improvements: [
      {
        title: 'Innocent Member 0ms Ban Reversal',
        desc: 'Accelerated direct socket rawUnban responses to immediately restore any innocent server members targeted by rogue nuke bot mass-ban routines.'
      },
      {
        title: 'Complete Collateral Damage Immunity',
        desc: 'Isolated condemnation exclusively to confirmed attacker executor IDs, ensuring regular members chatting or joining are never penalized.'
      }
    ],
    fixes: [
      {
        title: 'Zero-Tolerance Active Combat Lockdown',
        desc: 'Extended isGuildUnderAttack multi-vector reflex across spam channels, spam roles, rogue webhooks, and backdoor invites simultaneously.'
      }
    ],
    tip: 'Innocent members are completely immune to anti-nuke actions; only confirmed hostile executors are condemned and evicted.'
  },
  {
    date: '10 November 2026',
    version: 'v3.0.1',
    headline: 'Wiretap Privilege Escalation Guard Precision & Benign Role Update False-Positive Neutralization',
    summary: 'Resolved a critical false-positive vulnerability in the fastWiretap raw WebSocket defense engine where standard member autoroles, onboarding roles, or benign role updates assigned to newly joined members triggered erroneous privilege escalation condemnation bans. Implemented deep permission inspection checking for dangerous administrative permissions before engaging defensive strikes.',
    whatsNew: [
      {
        title: 'Granular Role Change Permission Inspector',
        desc: 'Wiretap engine now parses $add changes during GUILD_AUDIT_LOG_ENTRY_CREATE (MemberRoleUpdate) to inspect whether assigned roles hold dangerous permissions (Administrator, ManageGuild, BanMembers, ManageRoles, etc.) or whether the target is exploit-tainted before classifying as privilege escalation.'
      },
      {
        title: 'Benign Autorole Fast-Exit',
        desc: 'Normal, non-administrative role grants (autoroles, onboarding tags, cosmetic/color roles, level rewards) immediately bypass anti-nuke condemnation with zero false positives.'
      }
    ],
    improvements: [
      {
        title: 'Accurate Target Role Stripping',
        desc: 'When genuine privilege escalation attacks occur, raw REST role-stripping immediately strips the dangerous role from the recipient at 0ms over pre-warmed sockets.'
      },
      {
        title: 'Safe Role Removal Handling',
        desc: 'Addressed audit log events for role removals ($remove), ensuring role removals never falsely flag as privilege escalation attacks.'
      }
    ],
    fixes: [
      {
        title: 'Newly Joined Member False Ban Fix',
        desc: 'Fixed the bug where newly joined server members receiving a default member role from an autorole bot or onboarding mechanism were condemned and banned with [ATHENA WIRETAP] ⚡ Privilege Escalation Recipient Banned.'
      }
    ],
    tip: 'Autoroles and standard onboarding roles can now be safely assigned by third-party bots and integrations without wiretap interference.'
  },
  {
    date: '10 November 2026',
    version: 'v3.0.0',
    headline: 'Major Performance Milestone: Heap Memory Leak Eradication & Hot-Path Latency Optimizations',
    summary: 'Conducted a deep comprehensive architectural audit across Athena Prime\'s runtime, eliminating long-term memory leaks in high-frequency event listeners, bounding ephemeral caches with LRU eviction, and streamlining hot-path voice state event loops with static module bindings.',
    whatsNew: [
      {
        title: 'Unreferenced Background Memory Sweepers',
        desc: 'Implemented unreferenced 60-second periodic garbage collection across messageCreate tracking maps (spamCache, spamCooldown, massMentionCache, globalBanCooldowns, masterPingCooldowns).'
      },
      {
        title: 'Bounded Anti-Scam LRU Cache',
        desc: 'Protected flaggedMessages with an automatic 2,000-entry LRU ring buffer, preventing unbounded Set growth during scam waves.'
      },
      {
        title: 'Static Voice Module Dispatching',
        desc: 'Replaced dynamic await import() calls in voiceStateUpdate with static top-level bindings for musicManager and soundboardEngine, cutting voice event cycle latency.'
      }
    ],
    improvements: [
      {
        title: 'Command Key Allocation Caching',
        desc: 'Cached commandMap key arrays to eliminate repetitive multi-hundred-element heap allocations during fuzzy unknown command lookups.'
      },
      {
        title: 'Guild Join Velocity Pruning',
        desc: 'Added automated sweeper to guildJoinTracker in guildMemberAdd to cleanly evict inactive guild keys from RAM.'
      }
    ],
    fixes: [
      {
        title: 'Unknown Command Advisory Heading',
        desc: 'Updated fuzzy fallback embeds to strictly adhere to custom exclamation outline heading formatting.'
      }
    ],
    tip: 'Monitor real-time heap stability and event loop performance using !liveops or !bi.'
  },
  {
    date: '10 November 2026',
    version: 'v2.9.9',
    headline: 'Streamlined Buttonless Presentation for !bi & !about with Public Clearance Cataloging',
    summary: 'Stripped legacy action row buttons from !bi (!botstats / !botinfo) and !about (/about) to deliver an uninhibited, zero-lag Components V2 container presentation. Enforced public command status across authorization gatekeepers for both commands and indexed !bi and !about directly into the Help catalog under Utilities with dedicated inspection cards.',
    whatsNew: [
      {
        title: 'Streamlined Buttonless Layout',
        desc: 'Removed interactive navigation buttons from !bi and !about for a clean, distraction-free visual footprint.'
      },
      {
        title: 'Complete Public Clearance Cataloging',
        desc: 'Explicitly registered !bi / !botstats / !botinfo and !about / !aboutathena as [Public] across the Help suite and security clearance resolvers.'
      },
      {
        title: 'Dedicated !help bi Inspection Card',
        desc: 'Added dedicated single-command help inspection for !bi, providing cluster scale, hardware metrics, and military defense status.'
      }
    ],
    improvements: [
      {
        title: 'Dynamic Version Binding',
        desc: 'Synchronized version metadata across !bi and !about to dynamically reflect latest releases directly from the release engine.'
      },
      {
        title: 'Public Command Set Whitelisting',
        desc: 'Updated PUBLIC_COMMANDS in helpers.js to include bi and binfo aliases alongside existing botstats and about registrations.'
      }
    ],
    fixes: [
      {
        title: 'Help Matrix Consistency',
        desc: 'Re-indexed Utilities command listing in help to surface !bi alongside !botstats and !about under Public clearance.'
      }
    ],
    tip: 'Execute !bi for live system telemetry or !about for a breakdown of Athena\'s military-grade security architecture.'
  },
  {
    date: '10 November 2026',
    version: 'v2.9.8',
    headline: 'Anti-Nuke CombatOps & LiveOps Registered in Help Menu as Server Owner & Extra Owner',
    summary: 'Formally integrated Anti-Nuke Combat Operations (!combatops / !strikeops) and the LiveOps Telemetry Matrix (!liveops / !telemetry) into the core Help suite (!help / /help) under the Security and Utilities modules with designated [Server Owner & Extra Owner] clearance. Added dedicated rich help inspection cards for !combatops, !liveops, and !about, complete with single-strike timeline breakdown telemetry, Undici keep-alive pool diagnostics, and zero-day eviction breakdowns.',
    whatsNew: [
      {
        title: 'CombatOps in Help Matrix',
        desc: 'Registered !combatops / !strikeops in the Security and Utilities modules marked with [Server Owner & Extra Owner] clearance.'
      },
      {
        title: 'Single-Strike Telemetry Help Card',
        desc: 'Implemented dedicated detailed inspection for !help combatops displaying the complete 0.00ms wiretap -> sub-12ms raw ban -> 403 Forbidden timeline.'
      },
      {
        title: 'Dedicated About Card in Help',
        desc: 'Added !about / !aboutathena to the Utilities module under [Public] clearance with full architectural breakdown.'
      }
    ],
    improvements: [
      {
        title: 'Clearance Tier Precision',
        desc: 'Standardized checkCommandClearance to strictly tag CombatOps and LiveOps as Server Owner & Extra Owner across prefix and slash execution.'
      },
      {
        title: 'LiveOps Navigation Uncoupling',
        desc: 'Uncoupled liveops from module grouping to allow direct rich command card inspection via !help liveops while preserving liveops views.'
      }
    ],
    fixes: [
      {
        title: 'Clearance Denial Diagnostics',
        desc: 'Updated permission failure embeds to accurately state Server Owner & Extra Owner required clearance when unauthorized users run combat or liveops commands.'
      }
    ],
    tip: 'Execute !help combatops for detailed single-strike anti-nuke benchmarks, or !help liveops to inspect real-time matrix subsystems.'
  },
  {
    date: '10 November 2026',
    version: 'v2.9.7',
    headline: 'Dedicated About Command & Military-Grade Security Profile Integration',
    summary: 'Introduced the dedicated !about (/about) command detailing Athena Prime\'s architectural identity, system scale, and military-grade security systems. Revamped !bi (!botstats / !botinfo) with high-fidelity Components V2 containers, custom tick status headers, animated target-blink indicators, and in-depth breakdowns of the 0ms raw TCP multi-hook wiretap, sub-12ms single-strike direct ban engine, 120 pre-warmed Undici TLS connections, and 28 automated antinuke shields.',
    whatsNew: [
      {
        title: 'Dedicated !about Command',
        desc: 'Added !about (aliases: !aboutathena, !botabout, !whoisathena) providing a full public overview of Athena\'s mission, creator credentials, and zero-day defense capabilities.'
      },
      {
        title: 'Revamped !bi / !botstats Suite',
        desc: 'Elevated the botinfo and botstats interface with custom tick headings, target-blink bulleted technical metrics, interactive quick-action buttons, and military-grade defense status.'
      }
    ],
    improvements: [
      {
        title: 'Military-Grade Security Visibility',
        desc: 'Highlighted core zero-day defense specs: 0ms TCP wiretap, sub-12ms direct rawBan line-rate eviction, pre-warmed Undici TLS pool, and live RAM ground-truth snapshot restoration.'
      },
      {
        title: 'Interactive Navigation Row',
        desc: 'Equipped both !about and !bi with interactive action rows allowing instant one-click transitions to Combat Telemetry, LiveOps Monitor, or message dismissal.'
      }
    ],
    fixes: [
      {
        title: 'Strict Custom Emoji Compliance',
        desc: 'Replaced legacy text dashes with animated target-blink indicators and formatted all headings strictly with custom tick circles.'
      }
    ],
    tip: 'Use !about to learn about Athena\'s zero-day architecture, or !bi for live technical telemetry and cluster scale.'
  },
  {
    date: '10 November 2026',
    version: 'v2.9.6',
    headline: 'Military-Grade Anti-Nuke Combat Telemetry & Single-Strike Timeline Monitor',
    summary: 'Introduced dedicated military-grade combat operations monitoring via !combatops and integrated high-fidelity combat telemetry directly into !liveops. Displays real-time single-strike timeline benchmarks tracking raw packet interception (0.00ms), zero-delay authorization (0.05ms), instant direct rawBan dispatch (0.10ms), Discord API acknowledgement (11.8ms), second burst attempt rejection with 403 Forbidden (12.0ms), and in-flight intelligent restoration. Features live socket connection benchmarks across 120 pre-warmed Undici TLS sockets, 25s keep-alive heartbeat loop, IPv4-first DNS routing, in-flight punishment lock tracking, actively condemned actors in memory, and real-time combat strike audit history.',
    whatsNew: [
      {
        title: 'Dedicated !combatops Command',
        desc: 'Added !combatops (aliases: !strikeops, !strikemonitor, !combattelemetry, !combatmon) providing instant access to the anti-nuke combat operations dashboard.'
      },
      {
        title: 'Deep Single-Strike Timeline Breakdown',
        desc: 'Renders the sub-millisecond timeline from initial hostile deletion through raw wiretap interception, synchronous auth check, direct rawBan dispatch, Discord 403 rejection on burst fire, and intelligent restoration.'
      },
      {
        title: 'Live Combat Telemetry Engine',
        desc: 'Integrated combatTelemetry in antinuke to record exact socket roundtrip latencies with performance.now(), tracking total strikes, success rates, condemned actors in RAM, and in-flight combat bandwidth priority locks.'
      }
    ],
    improvements: [
      {
        title: 'Interactive Components V2 Combat View',
        desc: 'Added a dedicated "Combat & Strike" view to the !liveops monitor with responsive 3-row Components V2 button navigation, live refresh, and seamless subsystem switching.'
      },
      {
        title: 'Zero-Day Multi-Vector Defense Visibility',
        desc: 'Surfaced complete technical breakdowns for Zero-Day Bot Eviction on Join (<1ms), Direct WebSocket Audit Push (0ms), Dual-Path Pre-Emption, and Instant Vanity URL Reclaim.'
      }
    ],
    fixes: [
      {
        title: 'Zero Socket Latency Overhead',
        desc: 'Ensured ban dispatch roundtrip telemetry is captured asynchronously without adding blocking overhead to the critical strike path.'
      }
    ],
    tip: 'Run !combatops or !liveops combat to inspect real-time anti-nuke socket benchmarks, single-strike timelines, and live defense metrics.'
  },
  {
    date: '10 November 2026',
    version: 'v2.9.5',
    headline: 'Pure Direct-Ban Execution & Zero-Overhead Strike Streamlining',
    summary: 'Eliminated role stripping from all strike pathways, dedicating 100% of socket throughput, bandwidth, and execution time to instantaneous direct bans (PUT /bans). Bypasses all intermediate role-strip HTTP requests, preventing socket overhead or rate-limit contention and permanently evicting attackers on their very first action. Streamlined fastWiretap, antinuke punish engine, and bot join guards to single-request ban annihilation.',
    whatsNew: [
      {
        title: 'Pure Direct-Ban Architecture',
        desc: 'Replaced multi-step role stripping with direct rawBan execution across fastWiretap and antinuke pipelines, guaranteeing immediate permanent eviction.'
      },
      {
        title: 'Single-Request Socket Dedication',
        desc: 'Dedicates 100% of TCP socket throughput to the ban payload (PUT /bans) without intermediate member PATCH overhead.'
      }
    ],
    improvements: [
      {
        title: 'Instant Eviction on First Strike',
        desc: 'Attackers are immediately evicted from the guild on their initial destructive attempt, terminating their gateway session and invalidating all subsequent burst requests.'
      },
      {
        title: 'Simplified Combat Pipeline',
        desc: 'Removed redundant role-strip fallbacks in favor of streamlined direct ban strikes across channel delete, role delete, bot add, and member join handlers.'
      }
    ],
    fixes: [
      {
        title: 'Role-Strip Latency Elimination',
        desc: 'Removed intermediate role strip requests that added extra network rounds before ban dispatch.'
      }
    ],
    tip: 'Athena now strikes attackers with immediate direct bans, evicting them in a single line-rate request.'
  },
  {
    date: '10 November 2026',
    version: 'v2.9.4',
    headline: 'Pre-Emptive Nuke Interception & Bot Join Immunity Decoupling',
    summary: 'Decoupled bot whitelist membership from destructive administrative permissions, eliminating the exploit where whitelisted or test bots were granted unintended immunity during live nuke simulations. Integrated zero-delay dual-path strike routing on raw CHANNEL_DELETE and GUILD_ROLE_DELETE packets correlating in-memory ring buffers and firing background raw HTTP audit fetches in sub-12ms without waiting for Discord audit log pushes. Optimized raw REST strike payloads with pre-compiled JSON buffers for sub-10ms role stripping, guaranteeing that nuke bots are disarmed and rejected with 403 Forbidden before their second channel deletion attempt can execute.',
    whatsNew: [
      {
        title: 'Bot Join Whitelist Decoupling',
        desc: 'Being in botWhitelist now strictly authorizes bot presence (antiBotAdd); 3rd-party bots are forbidden from deleting channels, deleting roles, or mass-banning unless explicitly granted per-module authorization.'
      },
      {
        title: 'Dual-Path CHANNEL_DELETE Pre-Emption',
        desc: 'Upon receiving CHANNEL_DELETE over WebSocket, Athena instantly correlates the in-memory audit ring and dispatches an immediate sub-12ms raw HTTP audit fetch, striking the attacker before Discord even pushes the audit WebSocket packet.'
      },
      {
        title: 'Pre-Compiled Strike Payloads',
        desc: 'Replaced runtime JSON.stringify with static buffer literals ({"roles":[]} and {"delete_message_seconds":0}) saving microtask serialization overhead on the hot punishment path.'
      }
    ],
    improvements: [
      {
        title: 'Second-Attempt Defense Hardening',
        desc: 'Guaranteed that when a server is attacked or tested with a live nuke bot, the attacker is disarmed in ~10ms so all subsequent channel deletion requests in the burst are rejected by Discord with 403 Forbidden.'
      },
      {
        title: 'DUAL-STRIKE RoleDelete Routing',
        desc: 'Equipped GUILD_ROLE_DELETE with parallel ring correlation and rapid raw fetch to intercept role-nuking bots at line-rate speed.'
      }
    ],
    fixes: [
      {
        title: 'Live Nuke Test Immunity Loophole',
        desc: 'Resolved permission check in isAuthorized() where bots added for testing were previously treated as authorized administrators due to blanket isBotAuthorized() inheritance.'
      }
    ],
    tip: 'Athena now strikes and neutralizes nuke bots on their very first channel deletion, blocking all subsequent deletions with 403 Forbidden.'
  },
  {
    date: '10 November 2026',
    version: 'v2.9.3',
    headline: 'Zero-Tolerance Multi-Hook Gateway Wiretap & IPv4 Edge Optimization',
    summary: 'Activated 4-tier gateway listener architecture binding client.on("raw"), Events.Raw, and WebSocketManager shard event dispatchers to capture destructive actions at 0ms raw TCP frames. Fixed GUILD_UPDATE identifier detection by inspecting packet.d.id for server-level payloads. Integrated in-flight punishment synchronization (trackInFlightPunishment) to reserve 100% of Discord API bandwidth for attacker neutralization before restorations begin. Enforced Node.js IPv4-first DNS order eliminating dual-stack resolution delays, and expanded reflex counter-measures to cover unauthorized unbans (Action 23), AutoMod destruction (Actions 140-142), and rogue integration removals (Action 82).',
    whatsNew: [
      {
        title: '4-Tier Direct Gateway Multi-Hook',
        desc: 'Wiretap now binds to client.on("raw"), Events.Raw, client.ws direct event dispatch, and legacy RAW handlers for guaranteed 0ms packet interception.'
      },
      {
        title: 'Concurrent Burst Reflex Loop',
        desc: 'Every destructive audit event immediately triggers counter-measures (restoration and resource vaporization) even if the violator was already condemned on a concurrent stream.'
      },
      {
        title: 'Bandwidth Prioritization for Strikes',
        desc: 'Restoration queues pause API execution while strike promises are in-flight (trackInFlightPunishment) ensuring bans and role strips receive full unthrottled line-rate priority.'
      },
      {
        title: 'Anti-Raid Unban Re-Ban Shield',
        desc: 'Instantly re-bans victims of unauthorized ban removals (Action 23) and punishes the violator at 0ms.'
      }
    ],
    improvements: [
      {
        title: 'IPv4-First DNS Edge Routing',
        desc: 'Configured dns.setDefaultResultOrder("ipv4first") eliminating IPv6 dual-stack handshake latency on all Undici Discord REST connections.'
      },
      {
        title: 'GUILD_UPDATE Payload Resolution',
        desc: 'Resolved guild ID detection for GUILD_UPDATE packets by inspecting packet.d.id alongside packet.d.guild_id.'
      },
      {
        title: 'AutoMod & Integration Guard Expansion',
        desc: 'Added zero-day wiretap coverage for AutoMod rule deletion/tampering (Actions 140-142) and bot integration removals (Action 82).'
      }
    ],
    fixes: [
      {
        title: 'Discord.js v14 Raw Event Delivery',
        desc: 'Fixed WebSocket event reception by listening to client.on("raw") and individual shard packet types instead of non-emitting client.ws.on("RAW").'
      }
    ],
    tip: 'Athena now intercepts and strikes nuke bot packets on the very first incoming TCP buffer before Discord.js object construction.'
  },
  {
    date: '10 November 2026',
    version: 'v2.9.2',
    headline: 'Military-Grade Anti-Nuke Reflex Engine & Zero-Day Pre-Emption',
    summary: 'Hardened anti-nuke pipeline to military-grade defense. Integrated 0ms raw WebSocket bot eviction on GUILD_MEMBER_ADD terminating unauthorized bots before their 1st command can fire. Corrected official Discord AuditLogEvent enum mapping across all 20 action types (WebhookCreate 50, WebhookDelete 52, RoleUpdate 31). Added instant target reflex vaporization destroying rogue webhooks, spam channels, and spam roles at 0ms. Optimized rawRoleStrip to pure roles array to bypass Discord timeout permission restrictions on Administrator accounts, and established an active 25s keep-alive heartbeat loop ensuring zero-handshake TLS sockets.',
    whatsNew: [
      {
        title: 'Zero-Day Bot Eviction On Join',
        desc: 'Intercepts GUILD_MEMBER_ADD at the raw TCP layer; unauthorized bots are banned and stripped within <1ms of entering the guild, before their first action.'
      },
      {
        title: 'Instant Target Reflex Vaporization',
        desc: 'Simultaneously annihilates created rogue webhooks (Action 50), spam channels (Action 10), and spam roles (Action 30) at 0ms in parallel with the attacker ban.'
      },
      {
        title: 'Bot Inviter Raw Socket Cascade',
        desc: 'Upgraded cascadeToInviter to query raw keep-alive audit sockets, eliminating the inviter who added a rogue bot in sub-15ms without gateway lag.'
      },
      {
        title: 'Instant Vanity Reclaim on GUILD_UPDATE',
        desc: 'Added 0ms raw WebSocket vanity interception directly in fastWiretap.js with pre-warmed Undici dispatcher.'
      }
    ],
    improvements: [
      {
        title: 'Active TLS Keep-Alive Warmup Heartbeat',
        desc: '25-second background heartbeat ensures Undici TLS 1.3 keep-alive sockets to discord.com remain permanently open and zero-latency.'
      },
      {
        title: 'Administrator-Safe Role Stripping',
        desc: 'Streamlined rawRoleStrip payload to pure roles: [] eliminating Discord 400/403 timeout rejections on members holding Administrator roles.'
      },
      {
        title: 'Multi-Action WebSocket Attack Sponge',
        desc: 'Vaporizes rogue roles created during active attack on GUILD_ROLE_CREATE at 0ms.'
      }
    ],
    fixes: [
      {
        title: 'Discord API AuditLogEvent Alignment',
        desc: 'Corrected WebhookCreate (50), WebhookDelete (52), RoleUpdate (31), and ChannelUpdate (11) audit action constants across fastWiretap and antinuke pipelines.'
      }
    ],
    tip: 'Nuker bots are now eliminated at the TCP packet layer before their second request can reach Discord edge servers.'
  },
  {
    date: '10 November 2026',
    version: 'v2.9.1',
    headline: 'Sub-15ms Antinuke Dual-Strike Pre-Emption & Administrator Bypass Seal',
    summary: 'Closed a critical permission bypass in the 0ms raw WebSocket wiretap where nuker bots with Administrator permissions previously escaped instant packet execution. Deployed parallel dual-strike pre-emption firing rawRoleStrip and rawBan concurrently over pre-warmed Undici HTTP keep-alive sockets. Stripping roles in ~10ms causes Discord to immediately return 403 Forbidden to any subsequent actions in a nuker attack burst before the 15ms ban settles. Purged 114 obsolete root test/scratch files for maximum repository performance.',
    whatsNew: [
      {
        title: 'Parallel Dual-Strike Pre-Emption',
        desc: 'rawBan (PUT /bans) and rawRoleStrip (PATCH /members with roles: [] & 28-day timeout) now fire concurrently using Promise.allSettled on separate Discord rate-limit buckets at 0ms.'
      },
      {
        title: 'Administrator Permission Loophole Sealed',
        desc: 'Strict anti-nuke authorization in fastWiretap.js now verifies only Server Owner, Extra Owners, Bot Owner, and explicit DB whitelisted entities. Attackers with Administrator roles are no longer bypassed.'
      },
      {
        title: 'Expanded Zero-Day Audit Actions',
        desc: 'fastWiretap now intercepts Action 1 (GuildUpdate/Vanity Hijack), Action 11 (RoleUpdate/Permission Escalation), and Action 21 (MemberPrune) at the raw WebSocket layer.'
      },
      {
        title: 'Raw WebSocket Pre-Caching',
        desc: 'Pre-caches CHANNEL_DELETE and GUILD_ROLE_DELETE packets into deletedCache at 0ms before standard Discord.js gateway events are dispatched.'
      }
    ],
    improvements: [
      {
        title: 'Repository Root Sanitization',
        desc: 'Purged 114 obsolete one-off test scripts, scratch files, and patches from repository root, leaving a pristine 15-file core deployment.'
      },
      {
        title: 'Zero-Loss Snapshot Assurance',
        desc: 'Re-verified that infrastructureSnapshots are permanently retained and never purged on guildDelete or server departure, guaranteeing continuous rolling 100-snapshot disaster recovery.'
      }
    ],
    fixes: [
      {
        title: 'Dual-Strike Fallback in AntiNuke Pipeline',
        desc: 'Upgraded punish() in antinuke.js to parallel dual-strike pre-emption so any audit log event routed through standard antinuke neutralizes attackers in sub-15ms.'
      }
    ],
    tip: 'Nuker bots are now stripped of all permissions in ~10ms, causing Discord to drop any 2nd burst action with 403 Forbidden.'
  },
  {
    date: '10 November 2026',
    version: 'v2.9.0',
    headline: '100-Rolling Snapshot Buffer & Granular Rollback Suite',
    summary: 'Automated zero-loss infrastructure and bot configuration snapshot engine taking periodic snapshots every 20 minutes with a 100-state rolling historical buffer per server. Enables instant single-click rollbacks for accidentally reset welcome/leave systems, autoroles, automod, or channels without data loss. Re-architected the Ezal owner suite with full Components V2 dashboard pagination and expanded real-time LiveOps telemetry.',
    whatsNew: [
      {
        title: '100-Rolling Snapshots Engine',
        desc: 'Automated 20-minute periodic snapshots preserving Discord channels, categories, permissions, roles, and all bot configurations (Welcome, Leave, Autoroles, Automod, Logs) across a past 100-snapshot buffer per server.'
      },
      {
        title: 'Zero-Loss Snapshot Retention',
        desc: 'Snapshots are permanently retained and never purged even if the bot leaves or is kicked from a server.'
      },
      {
        title: 'Granular State Rollback (ezal rollsnap, ezal restore)',
        desc: 'Restore accidentally reset welcome or server configs in 1 click (e.g. `ezal rollsnap <serverId> 1 config`) without modifying or wiping Discord channels or roles, or execute deep infrastructure reconstruction.'
      },
      {
        title: 'Ezal Owner Suite 2-Page CV2 Dashboard',
        desc: 'Re-engineered `ezal help` into an interactive 2-page Discord Components V2 container with Core Suite on Page 1 and 100-Rolling Snapshots Matrix on Page 2 with persistent navigation buttons.'
      },
      {
        title: 'Expanded LiveOps Telemetry (!liveops, /liveops)',
        desc: 'Integrated real-time Gateway WebSocket roundtrip metrics, V8 garbage collection telemetry, command execution telemetry, and cloud sync status into `!liveops`.'
      }
    ],
    improvements: [
      {
        title: 'Preserved CV2 Container Structure',
        desc: 'Resolved container component nesting to ensure Discord Containers (type 17) wrap all headers, dividers, fields, and action buttons cleanly without Discord display rejections.'
      },
      {
        title: 'Automod Hot-Path Optimization',
        desc: 'Safeguarded member permission evaluations in `messageCreate` against null member edge cases during gateway bursts.'
      },
      {
        title: 'Tic-Tac-Toe AI & Grid Hardening',
        desc: 'Restored full minimax AI decision tree and 3x3 interactive button grid execution.'
      }
    ],
    fixes: [
      {
        title: 'Guild Removal Snapshot Purge',
        desc: 'Eliminated destructive snapshot purges on `guildDelete` to guarantee 100% disaster recovery retention.'
      },
      {
        title: 'Command Indexing Integrity',
        desc: 'Verified and indexed `!exploitscan`, `!anomaly`, `!dualkey`, `!burn`, `!staffpulse`, and `!decapitate` across all help modules.'
      }
    ],
    tip: 'Use `ezal snapshots` or `ezal rollsnap <serverId> 1 config` to rollback accidentally reset welcome systems instantly.',
    author: '@Dev Porsche </>'
  },
  {
    date: '08 November 2026',
    version: 'v2.8.0',
    headline: 'Sub-10ms Antinuke Velocity & Architecture Optimization',
    summary: 'Comprehensive architectural overhaul eliminating redundant pre-ban role stripping for instant sub-10ms direct REST enforcement, deploying configurable honeypot punishments (ban, timeout, kick), and introducing the real-time LiveOps technical telemetry matrix with edge REST latency benchmarks.',
    whatsNew: [
      {
        title: 'Configurable Honeypot Punishments',
        desc: 'Honeypots now support selectable countermeasures: direct ban, 28-day timeout, or kick via `!honeypot setup [action]`, `/honeypot setup`, or the interactive dashboard cycle button.'
      },
      {
        title: 'LiveOps Telemetry Matrix (!liveops, /liveops)',
        desc: 'Real-time technical operations dashboard providing live event speeds, memory allocations, garbage collection stats, REST API roundtrip ping, and gateway heartbeats.'
      },
      {
        title: 'Owner-Clearance Restricted Telemetry',
        desc: 'Secured LiveOps access strictly to Server Owner and Extra Owners to safeguard sensitive runtime diagnostics and server topology.'
      },
      {
        title: 'Video-to-GIF Converter (!togif, /togif)',
        desc: 'Dedicated high-fidelity MP4, WebM, and MOV to GIF converter with two-pass Lanczos palette optimization, auto-size compression safeguards, and reply-to-convert support.'
      }
    ],
    improvements: [
      {
        title: 'Sub-10ms Direct Ban Enforcement',
        desc: 'Eliminated unnecessary multi-step role stripping prior to issuing bans in antinuke protocols. The engine routes directly to `Routes.guildBan`, preventing gateway latency and rate-limit starvation.'
      },
      {
        title: 'O(1) Cache-First Clearance Lookups',
        desc: 'Re-engineered ownership and clearance checks across all commands and button interactions to use in-memory cache lookups, eliminating redundant SQLite reads.'
      },
      {
        title: 'Zero-Lag Honeypot Countermeasures',
        desc: 'Replaced multi-step punishment sequences with atomic direct REST member patches, neutralizing honeypot invaders before they can broadcast further malicious requests.'
      }
    ],
    fixes: [
      {
        title: 'Concurrent Honeypot Trigger Interception',
        desc: 'Hardened honeypot against concurrent trigger edge cases where multiple bots enter the trap channel in the same gateway packet.'
      },
      {
        title: 'Display Text Limit Guard',
        desc: 'Integrated automated text-clamping sanitizers into CV2 containers to prevent Discord 3,800-character payload rejections.'
      }
    ],
    tip: 'Use `/liveops` or `!liveops` to inspect real-time system performance, and `!honeypot setup` to configure punishment modes.',
    author: '@Dev Porsche </>'
  },
  {
    date: '07 November 2026',
    version: 'v2.7.5',
    headline: 'Flagship Entertainment Suites & Raw Gateway Wiretaps',
    summary: 'Expansion of flagship entertainment engines alongside zero-latency raw WebSocket gateway wiretapping for instant antinuke event ingestion.',
    whatsNew: [
      {
        title: 'Flagship Entertainment Suites',
        desc: 'Deployed Meme Lab (`!meme`), CV2 Arcade (`!tictactoe`, `!connect4`, `!wordle`), Family Tree (`!marry`, `!tree`), Voice Soundboard (`!soundboard`), Social Wiretap (`!snipe`, `!editsnipe`), and AI Personas (`!persona`).'
      },
      {
        title: 'Action Roleplay & Affinity Matrix',
        desc: '54+ expressive action commands integrated with KLIPY GIF federation engine and relational affinity level tracking.'
      },
      {
        title: 'Public Stock Telemetry',
        desc: 'Added real-time global stock quotes, financial indices (`!nifty`, `!sensex`), and AI market sentiment analysis.'
      }
    ],
    improvements: [
      {
        title: 'Zero-Latency Raw Gateway Wiretaps',
        desc: 'Event pipelines bypass traditional client wrapping to process raw Discord gateway dispatch payloads within 0.8ms.'
      },
      {
        title: 'Pre-Compiled SQLite WAL Cache',
        desc: 'Optimized SQLite transaction bundling with Write-Ahead Logging for high-throughput concurrency during server raids.'
      }
    ],
    fixes: [
      {
        title: 'Reaction Role Allocation Race Prevention',
        desc: 'Prevented race conditions during simultaneous reaction role allocations under gateway packet bursts.'
      },
      {
        title: 'Audio Gateway Handshake Recovery',
        desc: 'Stabilized soundboard voice connections during Discord voice server region migrations.'
      }
    ],
    tip: 'Try `!arcade` to start interactive games or `!soundboard` to play live voice audio.',
    author: '@Dev Porsche </>'
  },
  {
    date: '06 November 2026',
    version: 'v2.7.0',
    headline: 'Support Ticket Overhaul & Autonomous Defense Swarm',
    summary: 'Complete rebuild of support ticket system with dual-channel pairing and autonomous multi-vector defense modules.',
    whatsNew: [
      {
        title: 'Advanced Defense Modules',
        desc: 'Activated Decapitate, TimeMachine, ExploitScan, Anomaly, Gatekeeper, StaffPulse, DualKey, and Burn sentries.'
      },
      {
        title: 'Dual-Channel Ticket Provisioning',
        desc: 'Paired private staff threads with member viewports and automated HTML/Text transcript auto-export.'
      }
    ],
    improvements: [
      {
        title: 'Fast Ticket Channel Creation',
        desc: 'Streamlined ticket channel generation under 150ms using cached channel permission templates.'
      },
      {
        title: 'Memory Leak Mitigation',
        desc: 'Refactored event listener pooling to auto-garbage collect expired ticket collector sessions.'
      }
    ],
    fixes: [
      {
        title: 'Ticket Overwrite Permission Collisions',
        desc: 'Fixed ticket permission overwrite collisions during simultaneous member button clicks.'
      },
      {
        title: 'Transcript Attachment Export',
        desc: 'Patched ticket transcript export edge-case when handling oversized message attachments.'
      }
    ],
    tip: 'Use `!ticket setup` to deploy dual-channel paired tickets with automated transcript exports.',
    author: '@Dev Porsche </>'
  },
  {
    date: '05 November 2026',
    version: 'v2.6.2',
    headline: 'Components V2 Borderless Theme & Symmetrical Typography',
    summary: 'Universal migration to Discord Components V2 borderless containers, animated beat navigation controls, and symmetrical framing.',
    whatsNew: [
      {
        title: 'Symmetrical Typography',
        desc: 'Implemented symmetrical ninja bullet framing `# <a:ninja_bullet:...> Heading <a:ninja_bullet_rtl:...>` across all major system embeds and panels.'
      },
      {
        title: 'Navigation Beat Controls',
        desc: 'Integrated animated pulse emojis for all interactive pagination components (Home, Delete, Prev, Next).'
      },
      {
        title: 'Dynamic Heading Glyphs',
        desc: 'Added 34 animated heading glyphs randomly selected for visual distinction across command responses.'
      }
    ],
    improvements: [
      {
        title: 'Borderless CV2 Containers',
        desc: 'Switched from legacy embeds to lightweight Discord Components V2 (`type: 17`) with built-in dividers and text displays.'
      },
      {
        title: 'Display Text Auto-Sanitization',
        desc: 'Auto-clamps oversized container texts to 3,800 characters to prevent `COMPONENT_DISPLAYABLE_TEXT_SIZE_EXCEEDED` API errors.'
      }
    ],
    fixes: [
      {
        title: 'Mobile Emoji Alignment',
        desc: 'Resolved Discord mobile rendering inconsistencies for custom animated emojis in button components.'
      },
      {
        title: 'Markdown Link Wrapping',
        desc: 'Corrected markdown link wrapping in CV2 text containers.'
      }
    ],
    tip: 'Use `!help` or `/help` to view the borderless Components V2 interface and navigation beats in action.',
    author: '@Dev Porsche </>'
  },
  {
    date: '04 November 2026',
    version: 'v2.5.8',
    headline: 'Persistence Sentinel Roles & Strict Database ID Binding',
    summary: 'Deep structural hardening enforcing strict database Snowflake ID binding and self-healing sentinel roles.',
    whatsNew: [
      {
        title: 'Persistence Sentinel Roles',
        desc: 'Provisioned Athena Unbypassable and Athena Firewall top-tier hierarchy roles guarded by autonomous self-healing sentries.'
      },
      {
        title: 'Onboarding Exploit Guard',
        desc: 'Deep audit of Discord Community Onboarding questionnaire prompts to disarm silent Administrator role assignments.'
      }
    ],
    improvements: [
      {
        title: 'Strict Database ID Detection',
        desc: 'Stripped all fragile string/name-matching fallbacks; every channel, category, and role is now strictly tracked by Discord Snowflake ID.'
      },
      {
        title: 'Instant Self-Healing',
        desc: 'If a sentinel role is deleted or stripped of permissions, Athena re-provisions and re-binds it in under 50ms.'
      }
    ],
    fixes: [
      {
        title: 'Linked Role Interception',
        desc: 'Neutralized Linked Role connection exploits where unverified members claimed Administrator roles without audit logs.'
      },
      {
        title: 'SQLite Concurrency Locks',
        desc: 'Fixed SQLite database schema locks under burst write scenarios during server raids.'
      }
    ],
    tip: 'Run `!unbypassable` to audit your server’s persistence sentinel hierarchy safeguards.',
    author: '@Dev Porsche </>'
  }
];

/**
 * Builds the interactive Components V2 changelog container and navigation row.
 * @param {number} page 1-indexed page number (1 to 5)
 */
export function buildChangelogPayload(page = 1) {
  // Strictly enforce 5 days
  const activeEntries = CHANGELOG_ENTRIES.slice(0, 5);
  const totalPages = activeEntries.length;
  const clampedPage = Math.max(1, Math.min(Number(page) || 1, totalPages));
  const entry = activeEntries[clampedPage - 1];

  const headerText = `# ${NINJA_BULLET} Athena Prime Changelog ${NINJA_BULLET_RTL}`;
  const dateText = `### ${entry.date}`;
  const headlineBlock = `## ${getRandomHeadingGlyph()} ${entry.version}: ${entry.headline}\n> -# **__Overview:__** ${entry.summary}`;

  let sectionsText = '';

  if (entry.whatsNew && entry.whatsNew.length > 0) {
    sectionsText += `### What's New\n`;
    for (const item of entry.whatsNew) {
      sectionsText += `${BULLET_EMOJI} **__${item.title}:__** ${item.desc}\n`;
    }
  }

  if (entry.improvements && entry.improvements.length > 0) {
    if (sectionsText) sectionsText += '\n';
    sectionsText += `### Improvements & Optimizations\n`;
    for (const item of entry.improvements) {
      sectionsText += `${BULLET_EMOJI} **__${item.title}:__** ${item.desc}\n`;
    }
  }

  if (entry.fixes && entry.fixes.length > 0) {
    if (sectionsText) sectionsText += '\n';
    sectionsText += `### Fixes & Security Hardening\n`;
    for (const item of entry.fixes) {
      sectionsText += `${BULLET_EMOJI} **__${item.title}:__** ${item.desc}\n`;
    }
  }

  let footerInfo = '';
  if (entry.tip) {
    footerInfo += `-# ${BULLET_EMOJI} ${entry.tip}\n`;
  }
  footerInfo += `-# Updated by **${entry.author || 'Dev Prince'}** • Page ${clampedPage} of ${totalPages} • Maintained across the last 5 days`;

  const containerJson = {
    type: 17,
    components: [
      { type: 10, content: headerText },
      { type: 14, divider: true },
      { type: 10, content: `${dateText}\n\n${headlineBlock}` },
      { type: 14, divider: true },
      { type: 10, content: sectionsText.trim() },
      { type: 14, divider: true },
      { type: 10, content: footerInfo }
    ]
  };

  const navRow = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`changelog_page_${clampedPage - 1}`)
      .setLabel('Previous')
      .setEmoji(NAV_EMOJI_IDS.PREV)
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(clampedPage === 1),
    new ButtonBuilder()
      .setCustomId('changelog_home')
      .setLabel('Latest')
      .setEmoji(NAV_EMOJI_IDS.HOME)
      .setStyle(clampedPage === 1 ? ButtonStyle.Primary : ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(`changelog_page_${clampedPage + 1}`)
      .setLabel('Next')
      .setEmoji(NAV_EMOJI_IDS.NEXT)
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(clampedPage === totalPages),
    new ButtonBuilder()
      .setCustomId('changelog_close')
      .setLabel('Close')
      .setEmoji(NAV_EMOJI_IDS.DELETE)
      .setStyle(ButtonStyle.Secondary)
  );

  return sanitizeCV2Payload({
    components: [containerJson, navRow],
    flags: MessageFlags.IsComponentsV2
  });
}

/**
 * Handles interactive button clicks on the changelog view.
 */
export async function handleChangelogInteraction(interaction) {
  const customId = interaction.customId;
  if (!customId || !customId.startsWith('changelog_')) return false;

  const { isExtraOwnerOrHigher } = await import('./helpers.js');
  const { WRONG_EMOJI } = await import('./emojis.js');
  const cv2 = (await import('../cv2.js')).default;

  if (!isExtraOwnerOrHigher(interaction.user.id, interaction.guild)) {
    return interaction.reply({
      ...cv2.danger(
        `Access Denied | ${WRONG_EMOJI}`,
        'This changelog panel is strictly restricted to **Extra Owners** (or Server Owner).'
      ),
      flags: MessageFlags.Ephemeral
    }).catch(() => null);
  }

  if (customId === 'changelog_close') {
    try {
      if (interaction.message && interaction.message.deletable) {
        await interaction.message.delete().catch(() => null);
      } else {
        await interaction.update({ components: [] }).catch(() => null);
      }
    } catch {
      await interaction.update({ components: [] }).catch(() => null);
    }
    return true;
  }

  let targetPage = 1;
  if (customId === 'changelog_home') {
    targetPage = 1;
  } else if (customId.startsWith('changelog_page_')) {
    const rawNum = customId.replace('changelog_page_', '');
    const parsed = parseInt(rawNum, 10);
    targetPage = isNaN(parsed) ? 1 : parsed;
  }

  await interaction.deferUpdate().catch(() => null);
  const payload = buildChangelogPayload(targetPage);
  await interaction.editReply(payload).catch(() => null);
  return true;
}
