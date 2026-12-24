import { getRandomHeadingGlyph, BULLET_EMOJI, TICK_EMOJI, WRONG_EMOJI, WARN_EMOJI, NAV_EMOJI_IDS, NINJA_BULLET, NINJA_BULLET_RTL } from './emojis.js';
/**
 * Comprehensive Architectural & Command Explainer Registry for Athena Prime.
 * Provides granular, in-depth architectural breakdowns, zero-day exploit analysis,
 * and under-the-hood mechanics for all modules and commands.
 */

export const ARCHITECTURE_TOPICS = {
  security: {
    id: 'security',
    label: 'Security & Exploit Defense',
    aliases: ['antinuke', 'roleexploit', 'linkedroles', 'linkedrole', 'exploit', 'defense'],
    title: 'Security & Zero-Day Exploit Defense Architecture | <a:03_tick_circle:1565665642084827206>',
    description: 'Autonomous zero-day exploit mitigation, Linked Role interception, and raw API defense mechanics.',
    pages: [
      {
        pageTitle: 'Linked Role Exploit Analysis & The 60s Solution',
        content: `# ${getRandomHeadingGlyph()} 1. What is a "Linked Role"?
Discord has a built-in feature called **Linked Roles (Connections)**. Server administrators can set verification requirements on a role (such as having a connected Steam account with game hours, Reddit karma, YouTube, Twitter/X, GitHub, domain verification, etc.). When a member connects that account, Discord's internal system automatically grants the role to the member.

# 2. Why is this an exploit vector?
• When a moderator or bot gives someone a role, Discord logs an entry in the **Server Audit Log** (\`AuditLogEvent.MemberRoleUpdate\`) showing who gave the role.
• When Discord assigns a Linked Role, **NO AUDIT LOG ENTRY is created by an executor** (there is no moderator or bot recorded; executor is empty/null).
• **The Exploit:** If an unauthorized admin, a compromised bot, or a rogue setup configures a role with **Administrator** (or other dangerous permissions like \`Manage Server\`, \`Manage Roles\`, \`Ban Members\`, \`Manage Channels\`, etc.) as a Linked Role, any member can connect their account and self-claim Administrator permissions with zero audit log footprint.
• Standard antinuke bots that only monitor Audit Logs never see an event and fail to intervene, allowing the attacker to acquire Administrator privileges and nuke the server unnoticed.

# 3. The 60-Second Threshold Solution
As designed for Athena Prime:
• When a member receives an \`Administrator\` or dangerous role (\`guildMemberUpdate\`), check the audit logs immediately.
• If under a **60-second threshold** there is no audit log entry (or the executor is empty/self-assigned), it is identified as an unauthorized **Linked Role Exploit**.
• The bot must immediately strip the role, disarm the role's permissions, quarantine the user, and notify the Server Owner.`
      },
      {
        pageTitle: 'Real-Time Interceptor & Execution Systems',
        content: `# ${getRandomHeadingGlyph()} Real-Time Role Interceptor (\`src/events/guildMemberUpdate.js\`)
• **Trigger:** Fires dynamically whenever any member's roles change.
• **Checks:** Scans if the user gained any dangerous permission (\`Administrator\`, \`Manage Server\`, \`Manage Roles\`, \`Manage Channels\`, \`Ban Members\`, \`Kick Members\`, \`Manage Webhooks\`, \`Mention Everyone\`, or configured Admin Tier roles).
• **Exemption Matrix:** Skips only the Server Owner, Bot Owner, and Extra Owners.
• **60-Second Audit Log Cross-Examination:**
  1. Scans audit logs for an authorized \`MemberRoleUpdate\` within the last 60 seconds.
  2. If no audit log exists, or if the executor is empty/self-assigned, or if the executor is unauthorized:
     • **Instant Role Strip:** Immediately strips the dangerous role(s) from the member via direct Discord REST API.
     • **Disarms Compromised Role:** Revokes dangerous permissions from the role so no other user can exploit it via linked connection.
     • **Quarantine Containment:** Automatically places the exploiter into Quarantine isolation.
     • **Security Log & Owner Alert:** Dispatches a high-priority alert container to the server's security channel and DMs the Server Owner directly.

# God-Tier Execution Engine
• **Raw WebSocket Wiretap:** Sub-millisecond (<1ms) event processing guarantees strikes occur before attackers can broadcast nuke payloads.
• **10ms API Polling:** Continual verification ensuring zero unlogged bypasses or gateway drops.`
      },
      {
        pageTitle: 'Invite, Onboarding & Sentinel Role Hierarchy',
        content: `# ${getRandomHeadingGlyph()} Role-Based Invite & Onboarding Guard (\`src/events/inviteCreate.js\`, \`guildMemberAdd.js\` & \`onboardingGuard.js\`)
• **Trigger:** Real-time raw socket inspection upon invite creation, member join, and prompt audit.
• **Exploit Vectors Mitigated:** Neutralizes Discord Role-Based Invites (invites created with Admin/dangerous roles attached), Discord Onboarding & pre-linked role exploits carrying \`Administrator\`, \`Manage Server\`, \`Manage Roles\`, \`Ban Members\`, etc.
• **Zero-Day Invite Wiretap:** Instantly intercepts \`INVITE_CREATE\` packets; if an invite carries dangerous roles, Athena deletes the invite link in <1ms, disarms the role permissions, and quarantines unauthorized creators.
• **Join-Time Defense:** If a user joins holding dangerous roles from an invite link, Athena strips the roles, disarms the permissions, and quarantines the user before commands can execute.

# Persistence Sentinel Role Engine (\`src/utils/antiStrip.js\`)
• **Command:** \`!unbypassable\` / \`/unbypassable\`
• **Aliases:** \`!unb\`, \`!persistenceroles\`, \`!sentinels\`
• **Access Clearance:** Administrators, Server Owner, Extra Owners, and Bot Owners.
• **Role Hierarchy Positioning:** Establishes \`Athena Unbypassable\` and \`Athena Firewall\` directly below the bot's integration role.
• **Self-Healing Loop:** Automatically re-creates and heals sentinel roles if deleted, stripped, or tampered with by unauthorized staff.`
      },
      {
        pageTitle: 'Zero-Delay Role Stripping & Gateway Interception',
        content: `# ${getRandomHeadingGlyph()} 0ms Pre-Emptive Dangerous Role Stripping (\`src/events/guildMemberUpdate.js\`)
• **The Race Condition:** Nuke bots that exploit dangerous role grants or linked-role connections immediately execute destructive calls within 200-400ms. If an antinuke bot waits 1000ms for audit logs, the nuke bot can delete channels or roles before punishment occurs.
• **The 0ms Solution:** When any member receives a role carrying dangerous permissions (\`Administrator\`, \`ManageRoles\`, \`ManageChannels\`, \`BanMembers\`, \`KickMembers\`), Athena immediately strips the role at **0 milliseconds** before doing any verification.
• **Instant Progressive Verification Loop:** Athena executes an immediate progressive audit loop \`[0ms, 40ms, 100ms, 250ms]\` over pre-warmed Undici TLS sockets:
  1. **Authorized Admin/Owner:** If an authorized admin granted the role, Athena immediately and safely restores it.
  2. **Unauthorized / Exploit:** If no authorized audit entry exists or the grant was unauthorized, Athena keeps the role stripped, disarms dangerous permissions from the role itself, neutralizes rogue grantors via single-shot direct \`rawBan\`, and quarantines the recipient with permanent exploit taint tracking.
• **Result:** Exactly 0 live milliseconds where an attacker holds active Administrator permissions!`
      },
      {
        pageTitle: 'Mass Rogue Role/Channel Annihilation & Direct Strike',
        content: `# ${getRandomHeadingGlyph()} Rogue Channel & Role Annihilation Engine (\`src/utils/antinuke.js\`)
• **The Spam Nuke Vector:** Rapid nuke bots attempt to flood a guild with dozens of spam channels (e.g. \`nuked-by-xyz\`) or spam roles within 2-3 seconds.
• **Single-Hit Killshot (Raw TLS + H2) Neutralization:**
  • Pre-connected 12-socket raw kernel TLS pool (\`TCP_NODELAY\` + TLS session resumption) fires a single-shot \`rawBan\` (\`PUT /bans\`) with zero role-strip roundtrip overhead.
  • Any subsequent REST call dispatched by the nuke bot is immediately rejected by Discord with \`403 Forbidden\` / revoked session.
• **Rogue Entity Sweep Workers (\`annihilateRogueChannels\` & \`annihilateRogueRoles\`):**
  • Automatically scans live channels and roles created within the last 60 seconds against Athena's ground-truth baseline infrastructure snapshot.
  • Executes parallel batch deletions over warm raw TLS/Undici keep-alive sockets to vaporize all rogue spam channels and roles in sub-second time.
• **In-Flight Gateway Interceptors (\`roleCreate.js\` & \`channelCreate.js\`):**
  • When a guild is marked actively under attack (\`isGuildUnderAttack\`), newly arriving rogue spam roles and channels are intercepted and deleted at the gateway layer in sub-5ms before any permission overwrites can be written.

# 6 Core Antinuke Hardening Upgrades
• **1. Hostile Elimination API Priority:** 100% of Discord REST rate limits are strictly reserved for single-shot \`rawBan\`. Zero restorations run during an active attack so rate limits are never exhausted on restorations before eliminating the attacker.
• **2. Coordinated Multi-Account Burst Auto-Lockdown:** A 2-second server-wide sliding window across all untrusted users triggers an immediate emergency server lockdown if multiple accounts attempt coordinated single destructive actions.
• **3. Cascade Bot Inviter Punishment:** Automatically bans the member or rogue admin who invited an unauthorized rogue bot.
• **4. Parallel Role Member Restoration:** Infrastructure snapshots back up member role assignments and restore them in parallel batches alongside permissions.
• **5. Strict 3-Tier Restoration Ordering:** Restores Roles FIRST, Categories SECOND, and Channels THIRD to ensure zero parentage or permission misconfigurations.
• **6. Instant Vanity URL Sniping Guard:** Detects and immediately reclaims compromised vanity URLs upon unauthorized modifications.`
      },
      {
        pageTitle: 'Server Identity Rollback, Raid Defense & Diagnostics',
        content: `# ${getRandomHeadingGlyph()} Server Identity & Settings Rollback Guard (\`src/events/guildUpdate.js\`)
• **Monitored Vectors:** Server Name, Icon, Banner, Vanity URL, and Verification Level.
• **Zero-Day Reclaim:** If an attacker attempts to rename the server, delete the icon/banner, or tamper with verification, Athena intercepts the event, triggers \`directStrike\` to ban the violator, and instantly restores the original identity via direct API rollback.

# Unified Server Raid Defense Matrix (\`!raidmode\`)
• **Manual Lockdown:** \`!raidmode on\` immediately locks joining operations, auto-quarantines incoming accounts, and elevates the server's verification level to **VERY HIGH (Phone Verified required)** to stop disposable token floods.
• **Safe Restoration:** \`!raidmode off\` restores original baseline verification level from database and triggers parallel mass-unquarantine.
• **Join-Velocity Anti-Raid Shield (\`!raidmode auto on\`):** Tracks incoming join velocity. If join bursts breach the configured threshold (e.g. 8 joins / 5s), Athena automatically engages Raid Mode and elevates verification level to Phone Required without human intervention required.

# Security Diagnostics & Hierarchy Health (\`!health\` / \`!audit\`)
• Real-time diagnostic audit of bot role hierarchy, permissions, persistence roles, and Undici TLS socket latency to Discord API.

# Real-Time Security Live Audit & Records (\`!security records\` / \`!security live\`)
• **Live Memory Threat Stream:** SQLite memory ledger tracking up to 100 recent neutralized hostile incursions across all attack vectors (channel deletes, role creates, admin escalations, rogue bot additions, mass kicks/bans, and rogue invites).
• **Per-Incident Forensic Profiles:** Records the neutralized vector, perpetrator snowflake ID & tag, countermeasure verdict (\`BAN_APPLIED\`, \`ROLES_STRIPPED\`, \`QUARANTINED\`), execution latency in milliseconds (\`1-3ms execution\`), and automatic rollback repair state.
• **Components V2 Interactive Telemetry:** Provides interactive pagination controls (Previous / Next), live SQLite refresh, clear history, and direct transition back to the 32-module defense matrix.`
      }
    ]
  },

  unbypassable: {
    id: 'unbypassable',
    label: 'Persistence Sentinel Roles',
    aliases: ['unb', 'sentinels', 'persistenceroles', 'persist', 'sentinel'],
    title: 'Persistence Sentinel Role Hierarchy & Self-Healing | <a:03_tick_circle:1565665642084827206>',
    description: 'Top-tier administrative persistence sentinel roles and self-healing hierarchy safeguards.',
    pages: [
      {
        pageTitle: 'Sentinel Roles Architecture & Hierarchy',
        content: `# ${getRandomHeadingGlyph()} Persistence Sentinel Role Mechanics
Discord enforces strict role hierarchy mechanics:
• A bot can only assign, strip, or modify roles that are positioned strictly **below** its highest integration role.
• If an attacker creates an elevated role above existing moderators, traditional bots become powerless.

# The Athena Sentinel Solution
• Athena automatically provisions two core sentinel roles:
  1. \`Athena Unbypassable\` - The primary administrative sentinel role.
  2. \`Athena Firewall\` - The gateway and packet-filtering sentinel role.
• **Hierarchy Positioning:** Athena positions these roles at the highest feasible position under the bot's own role.
• **Database ID Tracking:** Sentinel role IDs are immediately stored into SQLite database configuration (\`db.updateGuildConfig\`).
• **Self-Healing Daemon:**
  • If a rogue admin or unauthorized bot attempts to delete a sentinel role (\`roleDelete\`), Athena instantly intercepts the event, re-creates the role via direct REST API, and restores its position and permissions.
  • If permissions are stripped from a sentinel role (\`roleUpdate\`), Athena reinstates the required bitfields within milliseconds.`
      }
    ]
  },

  onboarding: {
    id: 'onboarding',
    label: 'Onboarding Exploit Guard',
    aliases: ['neutralizeonboarding', 'onboardingguard'],
    title: 'Discord Onboarding Vulnerability & Neutralization Engine | <a:03_tick_circle:1565665642084827206>',
    description: 'Deep audit of Discord Community Onboarding prompt roles and automatic permission disarming.',
    pages: [
      {
        pageTitle: 'Onboarding Exploit Mechanics & Neutralization',
        content: `# ${getRandomHeadingGlyph()} Discord Onboarding Exploit Vector
• Discord Community Onboarding allows servers to configure questionnaire prompts (e.g. "What is your role?").
• Options can be linked to roles that are automatically assigned when a new user selects an option.
• **The Vulnerability:** A rogue administrator or compromised account can silently attach an **Administrator** role to an Onboarding prompt option.
• When a user joins and selects that option during onboarding, Discord's backend assigns the Administrator role **without generating an Audit Log executor event**.

# Athena Neutralization Engine (\`!neutralizeonboarding\`)
• **REST Audit:** Fetches \`/guilds/{guildId}/onboarding\` via raw Discord REST API.
• **Prompt Scanning:** Iterates through every prompt and option, cross-referencing assigned role IDs.
• **Dangerous Permissions Filter:** Checks if any option's role has:
  • \`Administrator\` (0x8)
  • \`Manage Guild\` (0x20)
  • \`Manage Roles\` (0x10000000)
  • \`Ban Members\` (0x4)
  • \`Kick Members\` (0x2)
  • \`Manage Channels\` (0x10)
  • \`Manage Webhooks\` (0x20000000)
• **Proactive Neutralization:**
  1. Updates the Onboarding prompt to remove the dangerous role reference.
  2. Disarms the role itself by wiping all dangerous permissions to \`0n\`.
  3. Quarantines any unauthorized accounts found holding the role.`
      }
    ]
  },

  automod: {
    id: 'automod',
    label: 'Automod & Filter Engine',
    aliases: ['filters', 'antilink', 'wordfilter', 'wf', 'linksallow', 'links'],
    title: 'Automated Moderation & Filter Engine Architecture | <a:03_tick_circle:1565665642084827206>',
    description: 'Real-time regex, punycode de-masking, invite blocking, and domain whitelist architecture.',
    pages: [
      {
        pageTitle: 'Multi-Tier Message Filtering Pipeline',
        content: `# ${getRandomHeadingGlyph()} Automod Real-Time Inspection Pipeline
Athena's automod engine inspects every message across Discord Gateway at raw velocity:

# Tier 1: Real-Time Invite Interception (\`!antiinvite\`)
• Analyzes content using strict regular expressions detecting:
  • \`discord.gg/<code|vanity>\`
  • \`discord.com/invite/<code|vanity>\`
  • Obfuscated invite patterns and zero-width spaces.
• Instantly deletes the message (<5ms) and warns/mutes the offender.

# Tier 2: Link & Phishing Guard (\`!antilink\` & \`!linksallow\`)
• Extracts all HTTP/HTTPS links and bare domain structures.
• De-obfuscates URL punycode, markdown links \`[text](url)\`, and embedded redirectors.
• Verifies domains against the guild's approved domain whitelist (\`linksallow\`).
• If unapproved links are detected, Athena deletes the message and logs forensic details.

# Tier 3: Word Filter (\`!wordfilter\` / \`!wf\`)
• Normalizes leetspeak, stripped punctuation, and repeated characters.
• Scans against server word filter list configured in the database.
• Granular Role Bypass: Server owners can whitelist specific roles (\`!automod bypass add @role\`) to allow staff to share links without triggering automod.`
      }
    ]
  },

  voice: {
    id: 'voice',
    label: 'Voice Grid, Server Tag Drag & Dynamic JTC Architecture',
    aliases: ['vcdrag', 'vcmove', 'massmove', 'massdc', 'voicegrid', 'voicecontrol', 'jtc', 'jointocreate', 'tempvc', 'jtctiers', 'jtcnormal', 'tieredjtc', 'jtcsuite'],
    title: 'Voice Grid, Server Tag Drag & Dynamic JTC Architecture | <a:03_tick_circle:1565665642084827206>',
    description: 'High-velocity loop dragging, 0ms Server Tag Auto-VC Drag, mass channel evacuations, dynamic JTC hubs, and Anti-Nuke security harmonization.',
    pages: [
      {
        pageTitle: 'Voice Drag Loops & Mass Relocation Mechanics',
        content: `# ${getRandomHeadingGlyph()} High-Velocity Voice Dragging (\`!vcdrag\`)
• **Objective:** Disrupts, confuses, or contains rogue actors across voice channels.
• **Aliases:** \`!vcdrag\` (\`!loopdrag\`, \`!vcloop\`) · \`!vcdragstop\` (\`!dragstop\`, \`!stopdrag\`) · \`!vcdraglist\` (\`!draglist\`, \`!vcdragusers\`)
• **Execution Mechanics:**
  1. Cycles the target member through all active voice channels sequentially at 0ms start delay.
  2. Runs via a managed non-blocking interval (\`activeDrags\` map) with configurable delays (default: 2s).
  3. Dispatches Discord REST \`PATCH /guilds/{id}/members/{user}\` setting successive \`channel_id\` values.
  4. Halted safely via \`!vcdragstop\`.
• **Immunity:** Automatically rejects dragging the Server Owner, Bot Owner, Extra Owners, and \`!moveprotect\` users.

# Mass Relocation & Disconnect (\`!massmove\` & \`!massdc\`)
• **Mass Move (\`!massmove\` / \`!vcmove\` / \`!moveall\`):** Atomically gathers all occupants of a source voice channel and transfers them to a destination channel with a 150ms buffer to respect Discord voice rate-limiting.
• **Mass Disconnect (\`!massdc\` / \`!vcdc\` / \`!massdisconnect\` / \`!dcall\`):** Forcibly kicks all occupants out of a voice channel by patching \`channel_id: null\`, instantly clearing raided or sound-spammed voice channels.`
      },
      {
        pageTitle: 'Server Tag Auto-VC Drag (0ms Gateway Lock) & All Aliases',
        content: `# ${getRandomHeadingGlyph()} 0ms Server Tag Auto-VC Drag Engine (\`!tagdrag\`)
• **Instant Gateway Activation (0ms Wait):** Fires immediately with zero 30–60s polling delay whenever a watched user joins or switches VC (\`voiceStateUpdate\`) OR equips a watched Discord Server Tag while already in VC (\`userUpdate\`).
• **PrimaryGuild Tracking Architecture:**
  1. Tracks \`user.primaryGuild\` (\`identityGuildId\`, \`identityEnabled\`, \`tag\`) in real time inside \`primaryGuildCache\`.
  2. Resolves target rules from \`@user\` (reads live Server Tag), exact 1–4 char tag text, \`discord.gg/invite\`, or Discord Server ID.
  3. Reuses \`activeDrags\` + \`database.js\` persistence (\`tagVcDrags.rules\`) with automatic 10s REST fallback verification inside active loops.
• **Auto-Stop & Extra Owner Manual Controls:**
  - **Automatic Release:** Stops the loop instantaneously when the member disables or switches their Server Tag (\`userUpdate\`).
  - **Extra Owner Pause (\`!tagdragstop\`):** Stops active drag and records the member in \`pausedUsers\`, preventing VC rejoins from restarting drag until resumed.
  - **Extra Owner Resume (\`!tagdragresume\`):** Clears pause override and immediately restarts dragging if the member is currently in VC wearing the tag.

# Complete Server Tag Drag Alias Registry (22 Aliases)
• **\`!tagdrag\` Aliases (14):** \`!tdrag\`, \`!servertagdrag\`, \`!dragtag\`, \`!vcdragtag\`, \`!tagvcdrag\`, \`!autotagdrag\`, \`!tagloop\`, \`!clandrag\`, \`!dragbytag\`, \`!vctagdrag\`, \`!stdrag\`, \`!tagvc\`, \`!servertag\`, \`!stagdrag\`
• **\`!tagdragstop\` Aliases (4):** \`!tdragstop\`, \`!stoptagdrag\`, \`!pausetagdrag\`, \`!tagstop\`
• **\`!tagdragresume\` Aliases (4):** \`!tdragresume\`, \`!resumetagdrag\`, \`!unpausetagdrag\`, \`!tagresume\``
      },
      {
        pageTitle: 'Join to Create (JTC) & 4-Tier Voice Hub Architecture',
        content: `# ${getRandomHeadingGlyph()} Dual-Mode JTC Infrastructure
Athena provides two flexible, auto-scaling Join-to-Create deployment models:

• **1. Normal Single Lobby Mode (\`!jtcnormal\` / \`!jtcsingle\`):**
  - Creates the \`Voice Rooms\` category and \`🔊 Join to Create\` voice channel.
  - When a user joins the lobby, Athena instantly generates \`<Name>'s Room\` and transfers the member.
  - Ideal for standard community servers desiring a minimalist temporary voice setup.

• **2. Tiered Preset Voice Hub (\`!jtcsetup tiers\` / \`!jtctiers setup\`):**
  - Creates a dedicated category (\`Athena Voice Hub\`) and 5 preset generator channels:
    - \`👤 Solo [1]\` — Spawns rooms with \`userLimit: 1\` (1v1 duels, private focus).
    - \`👥 Duo [2]\` — Spawns rooms with \`userLimit: 2\` (pair gaming, co-op).
    - \`🎮 Trio [3]\` — Spawns rooms with \`userLimit: 3\` (trios, tactical fireteams).
    - \`🔊 Squad [4]\` — Spawns rooms with \`userLimit: 4\` (4-player squad matches).
    - \`🌐 Unlimited [Free]\` — Spawns rooms with \`userLimit: 0\` (unlimited group hangout).
  - Deploys an exclusive \`#voice-controls\` persistent Interface Channel.

• **Persistent Interface Channel (\`#voice-controls\`):**
  - Read-only for \`@everyone\` with Discord Components V2 interactive dropdowns and 1-click control buttons.
  - Users can lock/unlock, ghost/unghost, claim ownership, adjust bitrates, and whitelist friends while connected.
  - Outfitted with **19 custom animated glyphs** across all select menu options and quick control buttons.

• **Voice Channel Status Subtitles (<a:pacha_arrow:1574537362610856010>):**
  - Generator lobbies automatically display styled Discord voice channel status subtitles ("Join 2 Create <Tier> VC") with the animated pacha arrow glyph.
  - Spawned temporary rooms automatically receive initial room statuses with owner override capabilities.

• **Strict Database ID Tracking (Renaming Immunity):**
  - Categories, interface channels, and generator channels are indexed in SQLite strictly by **Discord Snowflake ID**.
  - Admins can rename the category or generator channels in Discord at any time without breaking Athena's detection logic.`
      },
      {
        pageTitle: 'JTC Security Harmonization, Combat Priority & Anti-Nuke Sync',
        content: `# ${getRandomHeadingGlyph()} Anti-Nuke Harmonization (\`isJtcInfrastructure\`)
In traditional bots, temporary channel creation and deletion collides violently with Anti-Nuke engines, causing false tampering strikes and API queue starvation. Athena solves this via deep engine harmonization:

• **1. Sub-1ms Anti-Nuke Bypass:**
  - \`channelCreate.js\`, \`channelDelete.js\`, and \`channelUpdate.js\` inspect \`isJtcInfrastructure(guildId, channelId)\`.
  - Temporary room lifecycle events and admin category renames bypass Anti-Nuke rollback triggers instantly.
  - Room owners can lock, unghost, or rename their rooms without triggering Anti-Nuke tampering detections.

• **2. Combat Priority Silence (\`isGuildUnderAttack\`):**
  - During an active raid or nuke bot attack, Athena commits 100% of network sockets and REST throughput to ban strikes.
  - JTC automatically suspends new channel creations during active attacks, preventing API rate-limit starvation.

• **3. Anti-Flood Gateway Armor:**
  - Enforces an in-memory 3-second cooldown per member on lobby connections, completely neutralizing automated channel-spawn flood attacks.

• **4. Atomic Quarantine Role Integration:**
  - If a quarantine role exists, JTC injects \`ViewChannel: false, Connect: false\` deny overwrites directly into initial channel creation payloads with **zero extra REST calls**. Quarantined accounts can never access private JTC rooms.

• **5. Atomic Teardown Engine (\`!jtcdisable <standard|tiers|all>\`):**
  - Seamlessly purges categories, interface channels, generator VCs, and active temp rooms while registering deduplication locks to prevent false nuke alerts.`
      }
    ]
  },

  servertagdrag: {
    id: 'servertagdrag',
    label: 'Server Tag Auto-VC Drag (0ms)',
    aliases: ['tagdragarch', 'tagdrag_arch', 'servertag_arch', 'autotagdrag_arch'],
    title: 'Server Tag Auto-VC Drag (0ms Gateway Lock) | <a:03_tick_circle:1565665642084827206>',
    description: 'Zero-delay Server Tag voice drag triggered instantly by voiceStateUpdate and userUpdate gateway events with Extra Owner pause/resume and all 22 aliases.',
    pages: [
      {
        pageTitle: '0ms Detection Engine, Auto-Stop & Manual Pause/Resume',
        content: `# ${getRandomHeadingGlyph()} Dual-Event 0ms Detection Pipeline
Traditional bots poll REST profiles every 30–60 seconds, letting tagged users sit in VC unmoved. Athena combines two real-time gateway listeners for instantaneous 0ms activation:

• **1. VC Join / Hop Trigger (\`src/events/voiceStateUpdate.js\`):**
  - Immediately updates \`primaryGuildCache\` from \`newState.member.user\` and calls \`evaluateTagDragForMember\`.
  - Executes the first \`member.voice.setChannel\` move synchronously at \`0ms\` before starting the continuous rotation interval.

• **2. Live Tag Equip / Change Trigger (\`src/events/userUpdate.js\`):**
  - Discord.js v14 emits \`userUpdate\` in real time across \`USER_UPDATE\`, \`GUILD_MEMBER_UPDATE\`, and \`PRESENCE_UPDATE\`.
  - Equipping a watched Server Tag while sitting in any VC starts dragging at 0ms.
  - Removing or switching to another tag terminates the \`server_tag\` drag session immediately without waiting for the next tick.

• **3. Extra Owner Manual Controls & Safety Immunity:**
  - \`!tagdragstop <@user|all>\` (or \`!tagdrag stop\` / \`!vcdragstop @user\`) stops dragging AND persists the user into \`tagVcDrags.pausedUsers\`, so rejoining VC keeps them paused.
  - \`!tagdragresume <@user|all>\` clears the pause lock and resumes dragging immediately if they are still in VC wearing the tag.
  - **Strict Immunity:** Bot Owner, Server Owner, Extra Owners, and \`!moveprotect\` users are never dragged.`
      },
      {
        pageTitle: 'Syntax Reference & Complete Alias Matrix (22 Aliases)',
        content: `# ${getRandomHeadingGlyph()} Complete Command & Alias Registry
All commands below require **Extra Owner**, **Server Owner**, or **Bot Owner** clearance:

• **Configure Watched Server Tags:**
  - \`!tagdrag @user\` / \`!tagdrag add @user [sec]\` — Watch the Server Tag worn by a member.
  - \`!tagdrag add <TAG | serverId | discord.gg/invite> [sec]\` — Watch by 1–4 char tag, Server ID, or invite link.
  - \`!tagdrag list\` · \`!tagdrag toggle <tag|id|@user>\` · \`!tagdrag remove <tag|id|@user>\` · \`!tagdrag clear\`

• **\`!tagdrag\` Aliases (All 14):**
  - \`!tdrag\`, \`!servertagdrag\`, \`!dragtag\`, \`!vcdragtag\`, \`!tagvcdrag\`, \`!autotagdrag\`, \`!tagloop\`, \`!clandrag\`, \`!dragbytag\`, \`!vctagdrag\`, \`!stdrag\`, \`!tagvc\`, \`!servertag\`, \`!stagdrag\`

• **Pause / Stop Server Tag Drag (\`!tagdragstop <@user|all>\`):**
  - **Aliases (4):** \`!tdragstop\`, \`!stoptagdrag\`, \`!pausetagdrag\`, \`!tagstop\` (plus \`!tagdrag stop @user\` & \`!vcdragstop @user\`)

• **Resume Server Tag Drag (\`!tagdragresume <@user|all>\`):**
  - **Aliases (4):** \`!tdragresume\`, \`!resumetagdrag\`, \`!unpausetagdrag\`, \`!tagresume\` (plus \`!tagdrag resume @user\`)`
      }
    ]
  },

  moderation: {
    id: 'moderation',
    label: 'Moderation & Mass Actions',
    aliases: ['mod', 'massactions', 'antiban', 'antiraid', 'modmode'],
    title: 'Zero-Trust Moderation & Mass Action Defense | <a:03_tick_circle:1565665642084827206>',
    description: 'Throttled mass actions, anti-ban nuke protection, and reversible maintenance modmode.',
    pages: [
      {
        pageTitle: 'Mass Action Throttling & Rogue Admin Defense',
        content: `# ${getRandomHeadingGlyph()} Mass Action Throttling Engine
Athena actively monitors the velocity of destructive administrative actions:
• **Mass Ban / Kick Protection:** If an authorized admin account is compromised and begins rapid-fire banning members, Athena tracks execution velocity in an in-memory sliding window.
• **Threshold Interception:** When actions exceed configured thresholds (e.g. >3 bans within 10 seconds):
  1. The actor's administrative roles are immediately revoked via direct REST API.
  2. The account is placed into complete Quarantine containment.
  3. Server-wide Emergency Panic Lockdown (\`!panic\`) is automatically triggered to freeze the server.

# Reversible Maintenance Modmode (\`!modmode\`)
• During legitimate server revamps or migrations, owners need to perform bulk edits.
• Running \`!modmode on\` temporarily suppresses restoration and anti-nuke triggers for the Server Owner while maintaining audit trail logging.
• Once maintenance is finished, \`!modmode off\` re-arms all zero-day defense interceptors immediately.`
      }
    ]
  },

  quarantine: {
    id: 'quarantine',
    label: 'Quarantine Containment',
    aliases: ['isolation', 'quarantinesystem', 'qr', 'q', 'jail', 'freeze', 'isolate', 'unquarantine', 'unq', 'lift', 'unjail', 'unfreeze', 'release', 'free', 'pardon'],
    title: 'Zero-Trust Quarantine Isolation Architecture | <a:03_tick_circle:1565665642084827206>',
    description: 'Full guild channel permission overrides, role strip caching, and forensic isolation.',
    pages: [
      {
        pageTitle: 'Quarantine Setup & Containment Lifecycle',
        content: `# ${getRandomHeadingGlyph()} Zero-Trust Quarantine Containment
Athena's quarantine system provides full cryptographic isolation of compromised accounts:

# 1. Infrastructure Provisioning (\`!quarantine setup\`)
• Automatically establishes:
  • \`Quarantine Category\` (locked from view)
  • \`Quarantined Role\` (isolated permission bitfields)
  • \`Quarantine Text Channel\` (restricted staff communication)
  • \`Quarantine Voice Channel\`
• **Database ID Binding:** Channel and role IDs are permanently bound in SQLite database.

# 2. Synchronized Guild Isolation
• When a user is quarantined:
  1. Athena iterates through 100% of guild channels, setting permission overwrites for the Quarantined role to explicitly DENY \`ViewChannel\`, \`SendMessages\`, and \`Connect\`.
  2. The offender's active roles are backed up to the database, then stripped via API.
  3. The member is granted the Quarantined role and redirected to the quarantine text channel.

# 3. Clean Release & Role Restoration
• When released via \`!quarantine release <user>\`, Athena retrieves the preserved role IDs from SQLite and restores the member's original roles cleanly.`
      }
    ]
  },

  cloudsync: {
    id: 'cloudsync',
    label: 'Cloud Backup & Manifest',
    aliases: ['backup', 'cloud', 'backupsystem'],
    title: 'Cloud Backup & Persistence Manifest Architecture | <a:03_tick_circle:1565665642084827206>',
    description: 'Full guild snapshot serialization, cloud storage dispatch, and 1-click disaster recovery.',
    pages: [
      {
        pageTitle: 'Snapshot Serialization & Disaster Recovery',
        content: `# ${getRandomHeadingGlyph()} Cloud Backup & Persistence Architecture
Athena Prime guarantees server survival even against total guild wipeouts:

# 1. State Snapshot Serialization
• Every cloud backup captures:
  • **Channels:** Position, parent category, type, topic, bitrate, slowmode.
  • **Permission Overwrites:** Complete \`allow\` and \`deny\` bitfields for every role and member.
  • **Roles:** Name, color, hoist status, position hierarchy, icon, permissions bitfield.
  • **Emojis & Stickers:** Assets downloaded and bundled into encrypted storage.
  • **Server Config:** Vanity URL, afk channel, system channel, verification level.

# 2. Cloud Channel Storage
• Snapshots are serialized into encrypted JSON and dispatched to the designated private Cloud Storage channel.
• Backups feature interactive Components V2 verification cards and persistence manifest logs.

# 3. Sub-Second Disaster Recovery
• Running \`!backup load <id>\` restores 100% of server channels, permissions, and roles in exact hierarchical sequence.`
      },
      {
        pageTitle: 'Database Cloud Sync & Host Migration Engine',
        content: `# ${getRandomHeadingGlyph()} 1. Automated Persistent Snapshots (\`src/utils/cloudSync.js\` & \`!db\`)
• **Dual Data Storage Dispatch:** Every 20 minutes (and on boot), flushes in-memory \`db.cache\` to \`data/db.json\` and executes \`wal_checkpoint(TRUNCATE)\` on SQLite \`data/stats.db\`.
• **Complete Schema Coverage (53+ Categories):**
  • **Guild Configurations:** Prefixes, antinuke modules, thresholds, 2FA gates, autoroles, whitelists, auto-nicks.
  • **Heuristic Intelligence:** Staff velocity baselines and anomaly threat signatures from \`!learn\`.
  • **Role Authorization Matrix:** Three-tier role clearances (Admin, Mod, Staff) and global spam permits.
  • **Commerce & Themes:** Economy ledgers, role shop perks, wagers, and custom canvas rank themes (Hogwarts, Athena, Cyberpunk, Anime).
  • **Emergency Bitmasks:** Serialized channel permission bitmasks for 1-click zero-loss \`!unlockdown\` recovery.
  • **Community Data:** Tickets, XP leveling, counting streaks, giveaways, birthdays, auto-reacts, news feeds, sticky messages.

# 2. Zero-Downtime Host Migration Engine (\`checkAndAutoRestore\`)
• **Autonomous Detection:** When migrating the bot to a new VPS or cloud provider, boot-time check detects an empty database (0 guilds).
• **Instant Cloud Restoration:** Interrogates the designated Discord cloud backup channel, downloads the latest \`athena_db_*.json\` and \`stats_*.db\`, reconstructs local files, and hot-reloads memory without requiring a bot restart.
• **Forensic Manifest Diagnostics:** Posts structured breakdown cards confirming server count, security shields, and restored records directly to the backup channel.`
      }
    ]
  },

  auth: {
    id: 'auth',
    label: 'Access Control & Tiers',
    aliases: ['tiers', 'clearance', 'perms', 'tier'],
    title: 'Three-Tier Access Control & Role Authorization | <a:03_tick_circle:1565665642084827206>',
    description: 'Three-tier hierarchy (Admin, Mod, Staff), database ID binding, and privilege escalation guards.',
    pages: [
      {
        pageTitle: 'Three-Tier Authorization Matrix',
        content: `# ${getRandomHeadingGlyph()} Three-Tier Access Control System
Athena Prime separates security administration into distinct, tamper-proof tiers:

# Tier 1: Admin Tier (\`!auth admin @role\`)
• Granted access to server configuration, autoroles, verification setup, and sentinel deployment.
• Protected by the Real-Time Role Interceptor against unauthorized self-assignment.

# Tier 2: Mod Tier (\`!auth mod @role\`)
• Granted moderation execution permissions: mute, timeout, kick, warn, purge, and lock.
• Throttled by the Mass Action engine to prevent compromised mod accounts from mass-kicking members.

# Tier 3: Staff Tier (\`!auth staff @role\`)
• Granted community assistance permissions: ticket management, chat moderation, and slowmode controls.

# Database ID Enforcement
• All authorized roles are stored and verified by ID in SQLite database (\`auth_tiers\` table).
• Role name spoofing or role renaming is completely ineffective against Athena's ID-based validation.`
      }
    ]
  }
  ,
  learn: {
    id: 'learn',
    label: 'Autonomous Self-Learning & Lambda AI Threat Matrix',
    aliases: ['lambda', 'heuristics', 'ai', 'behavioral', 'ml', 'profiling', 'signature', 'signatures', 'lambdalearn', 'selflearn'],
    title: 'Autonomous Self-Learning, Lambda AI & Defense Flaw Matrix | <a:03_tick_circle:1565665642084827206>',
    description: 'Autonomous rogue bot threat learning, automated antinuke flaw diagnosis, root-cause forensic analysis & step-by-step remedies.',
    pages: [
      {
        pageTitle: 'Autonomous Self-Learning & Flaw Diagnostic Dashboard',
        content: `# ${getRandomHeadingGlyph()} 1. Interactive Components V2 Dashboard (\`!learn\` / \`!lambda\` / \`!learn status\`)
The **Autonomous Learning & Lambda AI Dashboard** provides real-time oversight of Athena's adaptive behavioral intelligence:
• **Live Telemetry Status:**
  - <a:uptime:1552608831060844575> **Active (Autonomous Self-Learning Engaged)**: Continuous profiling actively indexes rogue bot attacks, velocity fingerprints, and defense execution flaws.
  - <:off:1533844858983157851> **Inactive / Standby**: Heuristic threat learning is dormant while static deterministic velocity tripwires protect the guild.
• **Core Telemetry Metrics Tracked:**
  - **Total Threat Signatures Captured:** Rogue and anomalous attack patterns fingerprinted into SQLite storage.
  - **Hostile Bot Threats Profiled:** Dedicated metrics for rogue/compromised bot actions, tokens, and privilege abuse.
  - **Identified Defense Flaws & Failures:** Real-time count of attacks where antinuke encountered friction, hierarchy blocks, or execution limits.
  - **Baseline Staff Actions Profiled:** Aggregate legitimate staff actions indexed across channels, roles, and webhooks.
  - **False-Positive Guard Status:** Active verification preventing legitimate administrators from being penalized during normal maintenance.
  - **Lambda AI Neural Pipeline:** Powered by Google Gemini 3.8 Flash High Intelligence Pipeline for instant forensic autopsies.
• **Interactive Components V2 Controls:**
  - \`[Engage/Disengage Learning]\`: Toggles continuous adaptive profiling on or off.
  - \`[Run Baseline Scan]\`: Triggers on-demand full audit scan across staff, elevated roles, and webhooks.
  - \`[Signatures]\`: Displays paginated view of fingerprinted anomaly records.
  - \`[Flaws & Fixes]\`: Displays all recorded block failures, root causes, and step-by-step remedies.
  - \`[Run Security Fix Audit]\`: Live server hierarchy & permission audit checking Athena vs external bots.
  - \`[Lambda AI Autopsy]\`: Deep neural AI forensic breakdown of the latest threat or selected signature.
  - \`[Clear History]\`: Resets captured signature registry for the server.`
      },
      {
        pageTitle: 'Flaw Diagnostics, Lambda AI Autopsies & Subcommand Suite',
        content: `# ${getRandomHeadingGlyph()} 2. Autonomous Antinuke Flaw Diagnosis Engine
When a hostile bot executes a nuking event and Athena encounters friction or fails to completely block the action, Athena's **Autonomous Flaw Diagnostic Engine** immediately investigates:
• **Role Hierarchy Inversion Detection:**
  - If the attacking bot holds a role equal to or higher than Athena's role, Discord API returns Error 50013. Athena instantly diagnoses the exact role name and position gap, and instructs the owner to drag Athena to the top of Server Settings > Roles.
• **Missing Core Permissions Check:**
  - Detects if Athena lacks Administrator, Ban Members, Manage Roles, Manage Channels, or View Audit Log, specifying the exact missing grant.
• **Server Owner Immunity Verification:**
  - Identifies if actions were executed via owner credentials, providing immediate credential rotation and token containment steps.
• **Emergency Broadcast:**
  - Automatically sends high-priority flaw alerts to the security logs channel and DMs the server owner with step-by-step remediation fixes.

# 3. Comprehensive Subcommand Suite (\`!learn\` / \`!lambda\`)
Athena Prime supports full parity across standard text prefixes and Discord slash commands:
• \`!learn on\` / \`!learn off\` (or \`!lambda on / off\`): Toggles continuous autonomous self-learning.
• \`!learn flaws\` (or \`!lambda flaws\`): Displays recorded defense failures, exact root causes, and remedies.
• \`!learn fix\` (or \`!lambda fix\`): Performs live server audit and provides an actionable remediation checklist.
• \`!learn analyze [id]\` (or \`!lambda analyze\`): Synthesizes a Google Gemini 3.8 Flash forensic autopsy on an incident.
• \`!learn baseline\`: Real-time audit scan of staff, roles & webhooks.
• \`!learn signatures\`: Displays recorded threat signatures & velocity spikes.
• \`!learn clear\`: Resets captured signature registry for the server.

# 4. Persistent SQLite Storage (\`src/database.js\`)
• Powered by \`getNukeSignatures()\`, \`addNukeSignature()\`, \`updateNukeSignature()\`, \`getNukeFlaws()\`, \`clearNukeFlaws()\`, and \`getLearnBaseline()\`.`
      }
    ]
  },
  honeypot: {
    id: 'honeypot',
    label: 'Ghost Honeypot Sentinel',
    aliases: ['trap', 'honeypots', 'ghosttrap', 'canary', 'hp', 'raidertrap'],
    title: 'Ghost Honeypot Sentinel & Decoy Architecture | <a:03_tick_circle:1565665642084827206>',
    description: 'Invisible canary channel & role trapping token scrapers, selfbots, and raiders with configurable sub-10ms counter-measures.',
    pages: [
      {
        pageTitle: 'Under-the-Hood Honeypot Mechanics',
        content: `# ${getRandomHeadingGlyph()} 1. What is a Ghost Honeypot Sentinel?
A Honeypot is an invisible text channel and decoy role configured strictly hidden from normal human members (@everyone Deny ViewChannel), but visible to token scrapers, rogue userbots, and mass raid automation scripts that enumerate guild channels via raw WebSocket gateways.

# 2. Configurable Counter-Measure Strikes
• **Setup with Choice:** Choose the punishment during setup:
  - **Prefix:** \`!honeypot setup [ban|timeout|kick]\` (e.g. \`!honeypot setup timeout\`)
  - **Slash:** \`/honeypot setup [punishment: Direct Ban | 28-Day Maximum Timeout | Server Kick]\`
• **Interactive Dashboard Toggle:** The honeypot panel features a dedicated \`[Punishment: BAN / TIMEOUT / KICK]\` cycle button to switch punishments with one click.
• **Dedicated Subcommand:** Change punishments at any time with \`!honeypot punish <ban|timeout|kick>\` or \`/honeypot punishment <action>\`.
• **Sub-10ms Direct Execution:**
  - **Ban:** Single direct REST ban (\`Routes.guildBan\`) with 7-day message purge.
  - **Timeout:** Instant 28-day maximum timeout via direct \`Routes.guildMember\` PATCH.
  - **Kick:** Instant direct removal via \`Routes.guildMember\` DELETE.
  - Zero redundant role-stripping overhead before enforcement.

# 3. Sentinel Tripwire Architecture
• **Channel & Role ID Binding:** Both decoy entities are tracked strictly by Discord Snowflake ID (\`dbConfig.honeypotChannelId\` and \`dbConfig.honeypotRoleId\`) in SQLite.
• **Instant Message Interception:** In \`src/events/messageCreate.js\`, any packet received in the honeypot channel triggers an instant security execution in <10ms.
• **Forensic Telemetry:** Incident is logged into \`db.recordIncident\` with attacker ID, payload snippet, and sub-wire response latency.
• **Immunity Matrix:** Server Owner, Extra Owners, and Bot Owner are immune to false trips.`
      }
    ]
  },
  sectrack: {
    id: 'sectrack',
    label: 'Security Telemetry & Tracking Matrix',
    aliases: ['securitytrack', 'tracksec', 'antinuketrack', 'threattrack', 'shieldtrack', 'trackshield', 'secwatch', 'secradar', 'threatradar', 'secmonitor', 'guardtrack', 'trackops'],
    title: 'Security Telemetry & Unified Tracking Matrix | <a:03_tick_circle:1565665642084827206>',
    description: 'Interactive 6-view command inspecting every real-time anti-nuke tracker alongside architectural explanations.',
    pages: [
      {
        pageTitle: 'Tracked Subsystems & Command Reference (!sectrack)',
        content: `# ${getRandomHeadingGlyph()} 1. Command & All 12 Aliases
• **Prefix:** \`!sectrack [overview|transport|wiretap|auth|recovery|shields]\`
• **Aliases:** \`!securitytrack\`, \`!tracksec\`, \`!antinuketrack\`, \`!threattrack\`, \`!shieldtrack\`, \`!trackshield\`, \`!secwatch\`, \`!secradar\`, \`!threatradar\`, \`!secmonitor\`, \`!guardtrack\`, \`!trackops\`
• **Slash:** \`/sectrack [view]\` (**Clearance:** Server Owner, Extra Owner, Bot Owner)

# 2. The 5 Core Trackers Explained Live Inside !sectrack
• **Transport (\`!sectrack transport\`):** Monitors the 12 warm \`TCP_NODELAY\` Raw TLS sockets, IPv4 DNS cache, single-copy ban frame count, auxiliary raw dispatches (Vanity/Webhook/Channel/Role/Unban), and live Discord \`X-RateLimit-Remaining\` / 429 buckets.
• **Wiretap & Combat (\`!sectrack wiretap\`):** Inspects the 0ms Gateway Audit Ring Buffer (60 entries, 30s TTL), \`raceFirstTruthy\` REST 1.2s cooldowns, 2-second burst detector, RAM condemned actors, and single-shot \`rawBan\` latency (zero role-strip delay).
• **Auth & BotAdd (\`!sectrack auth\`):** Audits the O(1) \`Set\`/\`Map\` \`_whitelistIndex\`, \`_botWhitelistSets\`, \`botInviterMap\` bot-to-inviter lineage, and strict Owner/BotOwner-only BotAdd enforcement (keeping unwhitelisted owner-added bots at zero immunity).
• **Recovery & Snapshots (\`!sectrack recovery\`):** Displays live RAM channel/role ground-truth snapshots, \`markPendingSelfCreate\` markers (stopping Create-Before-Mark WS races), restoration queue depth, \`deletedCache\`, and security live records.
• **34 Shields & Sentinels (\`!sectrack shields\`):** Shows all 34 security modules, strict \`&&\` arming state, sentinel roles, 3.5s aligned \`antiStrip\` window, honeypot link, and mandatory 2FA disarm protection.`
      }
    ]
  },

  liveops: {
    id: 'liveops',
    label: 'LiveOps Telemetry Matrix',
    aliases: ['livemonitor', 'telemetry', 'sysmon', 'matrixmon', 'perfmon', 'mon'],
    title: 'LiveOps Telemetry & Performance Matrix | <a:03_tick_circle:1565665642084827206>',
    description: 'Real-time operational monitor displaying hardware telemetry, execution benchmarks, antinuke velocity, and daemon health.',
    pages: [
      {
        pageTitle: 'LiveOps Architecture & Telemetry Subsystems',
        content: `# ${getRandomHeadingGlyph()} 1. Clearance & Access Control
• **Clearance Required:** Strictly restricted to the **Server Owner** and authorized **Extra Owners** (and Bot Owner). Unauthorized users are strictly blocked.

# 2. Command Activation & Aliases
• **Prefix Command:** \`!liveops\` (Aliases: \`!livemonitor\`, \`!telemetry\`, \`!sysmon\`, \`!matrixmon\`, \`!perfmon\`, \`!mon\`)
• **Slash Command:** \`/liveops [view: overview | speed | antinuke | voice | daemons]\`
• **Direct View Jump:** \`!liveops speed\`, \`!liveops antinuke\`, \`!liveops voice\`, \`!liveops daemons\`

# 3. Telemetry Subsystems
• **Master Overview:** Realtime memory heap, RSS, external buffers, CPU user/system clock, Node.js event loop lag, SQLite WAL cache status, WebSocket heartbeat, and live REST HTTPS roundtrip ping.
• **Speed & Latencies:** Sub-10ms execution benchmarks for raw ban, role strip, channel lock, timeout, DB read/write, and audit log polling.
• **Antinuke & Heuristics:** Active tripwires, burst tracker, zero-trust enforcement velocity, and hostile elimination stats.
• **Voice Telemetry:** Active voice connections, audio pipeline latency, soundboard buffers, and channel sweepers.
• **Storage & Daemons:** Background worker telemetry (auto-deploy watcher, backup sync, thought broadcaster, stats channels).`
      }
    ]
  },
  decapitate: {
    id: 'decapitate',
    label: 'Webhook Decapitation Engine',
    aliases: ['purgehooks', 'antiwebhook', 'wipehooks'],
    title: 'Malicious Webhook Decapitation Engine | <a:03_tick_circle:1565665642084827206>',
    description: 'Ultra-fast parallel sweep and eradication of rogue webhook endpoints across all guild channels.',
    pages: [
      {
        pageTitle: 'Webhook Attack Vectors & Parallel Sweeping',
        content: `# ${getRandomHeadingGlyph()} 1. The Webhook Zero-Day Threat
Webhooks represent one of Discord's most devastating silent attack vectors. When a staff account or bot is compromised, attackers frequently generate hidden webhooks across dozens of channels. Even if the compromised account is banned, the webhooks remain active and can be used to spam malicious phishing links or mass-mention @everyone repeatedly.

# 2. Parallel Decapitation Mechanics (\`!decapitate\`)
• **Single-Call Enumeration:** Fetches all guild webhooks in one REST call via \`guild.fetchWebhooks()\`.
• **Whitelist Filtering:** Preserves verified webhooks owned by Athena Prime or explicitly whitelisted by the Server Owner.
• **Concurrent Destruction:** Dispatches parallel deletion calls across all rogue endpoints concurrently using \`Promise.allSettled\`, eliminating dozens of hostile webhooks in under 15ms.`
      }
    ]
  },
  timemachine: {
    id: 'timemachine',
    label: 'Time-Machine Delta Rollback',
    aliases: ['snapshot', 'deltarollback', 'tm'],
    title: 'Time-Machine Snapshots & Delta Rollback | <a:03_tick_circle:1565665642084827206>',
    description: 'Lightweight rapid structural snapshots of channels, permissions, and roles with 1-click delta restoration.',
    pages: [
      {
        pageTitle: 'Delta Snapshots & Hierarchy Reconstruction',
        content: `# ${getRandomHeadingGlyph()} 1. Time-Machine Architecture
Unlike bulky full-server clones that trigger severe Discord API rate limits, Athena's Time-Machine captures a lightweight **Delta Snapshot** focusing purely on structural architecture:
• Channel names, types, category parents, positions, and permission overwrites.
• Role names, colors, hoists, positions, permissions, and mentionable states.

# 2. Automated Delta Rollback (\`!timemachine restore <id>\`)
• Computes the difference (delta) between current server state and the snapshot.
• Reconstructs missing roles and channels with exact permission overwrites.
• Re-applies category parents and ordering with 3-tier precedence.`
      }
    ]
  },
  exploitscan: {
    id: 'exploitscan',
    label: 'Server Permission Exploit Scanner',
    aliases: ['auditperms', 'secscan', 'permscan'],
    title: 'Server Permission Exploit Scanner | <a:03_tick_circle:1565665642084827206>',
    description: 'Deep heuristic scanning of @everyone permissions, role hierarchy leaks, and unshielded integration vectors with 1-click Auto-Patch.',
    pages: [
      {
        pageTitle: 'Vulnerability Analysis & Auto-Patch',
        content: `# ${getRandomHeadingGlyph()} 1. Permission Matrix Exploit Scanning
Over 80% of server security breaches stem from misconfigured permissions:
• **@everyone Leaks:** Dangerous permissions accidentally granted globally (Administrator, Manage Server, Manage Roles, Manage Channels, Ban Members, Kick Members).
• **Hierarchy Inversions:** Roles with Administrator placed higher than Athena's highest role, preventing automated interception.
• **Verification Vulnerabilities:** Servers set to None verification allowing unverified disposable bots to join and spam.

# 2. 1-Click Auto-Patch (\`!exploitscan patch\`)
• With a single button click, Athena automatically strips all administrative and moderation permissions from @everyone and secures the server perimeter.`
      }
    ]
  },
  dualkey: {
    id: 'dualkey',
    label: 'Dual-Key Nuclear Authorizations',
    aliases: ['twomanrule', 'nuclearauth'],
    title: 'Dual-Key Nuclear Authorizations & Two-Man Rule | <a:03_tick_circle:1565665642084827206>',
    description: 'Military two-man rule preventing rogue actions by requiring secondary Extra Owner authorization.',
    pages: [
      {
        pageTitle: 'The Two-Man Rule Security Standard',
        content: `# ${getRandomHeadingGlyph()} 1. Why Dual-Key Security?
In high-security environments, destructive commands (like \`!unbanall\`, \`!emergency\`, \`!wipeemojis\`, and \`!lockdown 3\`) can cause catastrophic server disruption if triggered by a single compromised staff account.

# 2. Dual-Key Execution Workflow
• When enabled (\`!dualkey on\`), executing a protected command freezes the command on operational hold for 5 minutes.
• A distinct Extra Owner or the Server Owner must approve the action by clicking **[Authorize Nuclear Action]** or typing \`!dualkey auth <id>\`.
• Self-authorization is strictly prohibited.`
      }
    ]
  },
  neural: {
    id: 'neural',
    label: 'Athena Neural AI Matrix',
    aliases: ['ai', 'ask', 'gemini', 'neuralengine', 'toxicity', 'triage'],
    title: 'Athena Prime Neural AI Matrix & Cognitive Safeguards | <a:03_tick_circle:1565665642084827206>',
    description: 'Multi-provider AI intelligence, AI Toxicity AutoMod, and Smart Ticket Triage.',
    pages: [
      {
        pageTitle: 'AI Engine & Container Architecture',
        content: `# ${getRandomHeadingGlyph()} 1. Multi-Provider Fallback Matrix
• **Primary:** Google Gemini 3.8 Flash API for advanced reasoning when \`GEMINI_API_KEY\` is configured.
• **Autonomous Fallback:** High-speed edge inference providing resilient fallback responses.
• **Native Emoji Scrubbing:** Filters out unicode Discord emojis to strictly uphold Athena's brand identity.

# 2. Strict AI Invocation Protocol
• **Dedicated Invocations:** AI answers are strictly restricted to the \`!ask\` and \`/ask\` commands.
• **AI Mode:** Server owners can toggle conversational channel mode (\`!aimode channel #channel\`) to bind AI chat to a specific channel.
• **Accent Borderless CV2 Container:** Formats responses with server accent colors, section dividers, and markdown styling.`
      },
      {
        pageTitle: 'AI Toxicity & Sentiment AutoMod Architecture',
        content: `# ${getRandomHeadingGlyph()} 1. AI Toxicity & Sentiment AutoMod Mechanics
• **Proactive Interception:** Scans message streams in real time for severe toxicity, aggressive targeted arguments, hate slurs, and malicious doxxing attempts before human moderators need to intervene.
• **Doxxing Detection Matrix:**
  • **IPv4 / IPv6 Broadcasts:** Intercepts raw IP address leaks combined with dox context or packet keywords (\`lives at\`, \`dox\`, \`swat\`, \`leak\`).
  • **Social Security Numbers (SSN):** Regex heuristic scans for PII SSN patterns (\`000-00-0000\`) under zero-tolerance protocol.
  • **Phone Number & Residential Address Doxxing:** Identifies residential address formats and telephone numbers paired with malicious intent keywords.
• **Autonomous Penalties:**
  • Automatically purges the offending payload from chat.
  • Applies escalating timeouts (15 minutes for toxicity/slurs, 1 hour for critical doxxing/SSN leaks).
  • Dispatches forensic security incident cards to the configured security log channel.

# 2. Strict Optional Deployment
• **Default State:** Disabled by default (\`aiToxicityEnabled: false\`) to preserve complete server autonomy.
• **Configuration Toggles:**
  • Prefix: \`!automod ai on\` / \`!automod ai off\`
  • Slash: \`/automod subcommand:ai_toxicity\`
  • Interactive Dashboard: One-click toggle button in \`!automod advanced\` panel.`
      },
      {
        pageTitle: 'Smart Ban Appeals & Ticket Triage Architecture',
        content: `# ${getRandomHeadingGlyph()} 1. Smart Ticket Triage & Categorization
• **Cognitive Issue Classification:** Automatically classifies user support tickets and modal submissions into clear administrative domains:
  • **Ban Appeal & Punishment Dispute:** Escalates punishment disputes with urgent priority, prompting staff to review moderation audit logs.
  • **Billing & Store Fulfillment:** Directs store and coin inquiries to economy ledgers and fulfillment records.
  • **Bug & Exploit Report:** Flags system glitches with high priority for developer reproduction.
  • **Member Harassment & Safety Report:** Immediately alerts moderators to safety issues and toxic behavior.
  • **General Support & Inquiries:** Organizes standard server inquiries.
• **Automated Executive Summary:** Generates concise 1-2 sentence executive briefs of member inquiries so staff do not need to read long disjointed paragraphs.
• **Actionable Recommendations:** Suggests concrete next steps for support moderators directly inside the ticket channel.

# 2. Optional Setup & Administrative Control
• **Setup Integration:** Can be toggled on directly during ticket deployment:
  • Prefix: \`!ticket setup <#category> <@staffRole> [ai_on]\`
  • Slash: \`/ticket setup category:<cat> staff_role:<role> ai_triage:true\`
• **Standalone Control:**
  • Command: \`!ticket ai on|off\` or \`/ticket ai enabled:true|false\`
  • Ticket Panel Manager: One-click interactive toggle button (\`tp_toggle_ai\`) in \`!ticketpanel\`.`
      }
    ]
  },
  economy: {
    id: 'economy',
    label: 'Commerce & Role Fulfillment Engine',
    aliases: ['shop', 'coins', 'balance', 'daily'],
    title: 'Server Commerce & Role Privilege Matrix | <a:03_tick_circle:1565665642084827206>',
    description: 'Persistent currency ledger, interactive coinflip wagering, and automated role shop.',
    pages: [
      {
        pageTitle: 'Economy & Shop Mechanics',
        content: `# ${getRandomHeadingGlyph()} 1. Persistent Currency Ledger
• **SQLite & JSON Storage:** Tracks wallet, vault reserves, and daily streak counters per guild.
• **Daily Stipends:** Consecutive streak bonus rewarding active members up to +600 bonus coins.
• **Cloud Backup Sync:** All economy balances and shop item mappings are continuously synchronized into Discord Cloud Backups.

# 2. Role Shop & Instant Fulfillment
• **Item Registration:** Administrators list purchasable perks with \`!shop add <name> <price> <@role>\`.
• **ID-Based Role Assignment:** When a member purchases an item (\`!shop buy <itemId>\`), coins are deducted atomically and the role is assigned by Role ID.`
      }
    ]
  },

  defcon: {
    id: 'defcon',
    label: 'DEFCON Defense Matrix Architecture',
    aliases: ['defcon', 'threatmatrix', 'panicmode', 'emergencymode', 'dashboard', 'commandcenter', 'omni'],
    title: 'DEFCON Defense Matrix & Panic Architecture | <a:03_tick_circle:1565665642084827206>',
    description: 'Autonomous 5-tier threat posture, parallel batched lockdown execution (~1.2s), and zero-loss snapshot rollback.',
    pages: [
      {
        pageTitle: 'The 5-Tier Readiness Spectrum (DEFCON 5 to 1)',
        content: `# ${getRandomHeadingGlyph()} DEFCON Defense Matrix Posture
Athena Prime models military Defense Readiness Conditions (DEFCON) to provide structured threat escalation:

• **DEFCON 5 (Peacetime / Normal Operations):**
  - Baseline operation mode.
  - Sub-millisecond (<1ms) WebSocket wiretap running in background.
  - 60-second Linked Role audit log cross-examination active on \`guildMemberUpdate\`.
  - Normal server verification levels.

• **DEFCON 4 (Guarded / Elevated Surveillance):**
  - Passive staff velocity heuristics tracking rapid role, channel, or webhook actions.
  - Phishing, token stealer, and fake nitro domain filters active.
  - Zero-day invite link inspection neutralizes dangerous permission links in <1ms.

• **DEFCON 3 (Elevated / Heightened Raid Alert):**
  - Join-velocity burst monitoring triggered (default: 8 joins in 5 seconds).
  - Minimum account age restrictions active; automated quarantine armed.
  - Pre-lockdown permission bitmask caching ready in database memory.

• **DEFCON 2 (Severe / Raid Mode Auto-Quarantine):**
  - Engaged automatically via join burst or manually via \`!raidmode on\`.
  - Elevation to **Very High (Verified Phone Required)**.
  - All new incoming joins isolated into \`.   You Have Been Quarantined\`.

• **DEFCON 1 (Maximum Critical / Emergency Blackout):**
  - Engaged via \`!panic\`, \`!emergency\`, or \`!lockdown 3\`.
  - Total server blackout: all public channels hidden or muted for \`@everyone\`.
  - Concurrent batched REST execution (8 channels/chunk) finishes in **~1.2 seconds**.`
      },
      {
        pageTitle: 'Parallel Batched REST Engine (~1.2s Speed)',
        content: `# ${getRandomHeadingGlyph()} Batched Concurrent Execution Engine
Traditional bots execute channel permission alterations sequentially in a single-threaded loop:
\`\`\`js
// Legacy slow approach (15-25 seconds lag):
for (const channel of channels) {
  await channel.permissionOverwrites.set(...); // Triggers lag, attackers exploit the window
}
\`\`\`

Athena Prime employs **Micro-Batched Parallel REST Workers**:
• **Chunk Size (BATCH_SIZE = 8):** Channels are divided into concurrent slices of 8.
• **Concurrent Execution (\`Promise.allSettled\`):** All 8 channels mutate in parallel, maximizing Discord's global per-route bucket throughput without tripping HTTP 429 secondary rate limits.
• **Execution Benchmark:** 60-channel server lockdown or restoration completes in **~1.2 seconds** instead of 20+ seconds.
• **Anti-Bypass Phone Shield:** In Tier 2 and Tier 3 lockdowns, verification is elevated so attackers cannot bypass channel permissions using unverified alt accounts.`
      },
      {
        pageTitle: 'Zero-Loss Bitmask Snapshots & Recovery Manual',
        content: `# ${getRandomHeadingGlyph()} Pre-Lockdown Bitmask Snapshot Serialization
Before any permission is modified, Athena serializes every channel's exact allow/deny bitfield into \`db.cache.lockdownSnapshots\` on disk:
• **Preserves Complex Permissions:** Private staff channels, bot gates, and VIP perms are captured bit-for-bit (\`BigInt\` allow/deny).
• **1-Click Rollback:**
  - Command: \`!unlockdown\` or \`!unpanic\`
  - Interactive Button: \`[Lift Lockdown]\` attached to alert banners.
• **Rollback Integrity:** Replays the exact bitmasks back into the Discord REST API in ~1.2s, restores baseline verification level, reverts raid mode, and flushes database snapshot memory.`
      }
    ]
  },

  lockdown: {
    id: 'lockdown',
    label: 'One-Click Panic Lockdown',
    aliases: ['paniclockdown', 'unlockdown', 'tierlockdown'],
    title: 'One-Click Emergency Panic Lockdown Architecture | <a:03_tick_circle:1565665642084827206>',
    description: 'Tiered 1-click server blackout defense, ~1.2s parallel batching, and pre-lockdown bitmask recovery.',
    pages: [
      {
        pageTitle: 'Tiered Lockdown Protocols (Tiers 1, 2, 3)',
        content: `# ${getRandomHeadingGlyph()} Emergency Panic Lockdown Tiers
• **Tier 1 (Soft Lockdown):** Denies \`SendMessages\`, thread creation, and voice \`Speak\` across all public channels for \`@everyone\`.
• **Tier 2 (Medium Lockdown):** Tier 1 + Denies \`AddReactions\`, \`UseApplicationCommands\`, \`AttachFiles\`, and \`EmbedLinks\`. Automatically engages Server Raid Mode and elevates verification to Phone Required.
• **Tier 3 (Nuclear Lockdown):** Total server dark mode. Denies \`ViewChannel\` across all channels (keeping rules/quarantine visible with Send denied) and disallows voice connections.
• **Pre-Lockdown Snapshot Persistence:** Prior to altering any permissions, Athena serializes all channel overwrite bitmasks into \`db.cache.lockdownSnapshots\` on disk.`
      },
      {
        pageTitle: 'Zero-Loss State Restoration Engine',
        content: `# ${getRandomHeadingGlyph()} State Restoration Engine (\`!unlockdown\` / \`/unlockdown\`)
• **Database Snapshot Lookup:** Retrieves the exact bitmasks snapshotted prior to panic lockdown engagement.
• **Parallel Batched Restoration:** Iterates through channels in concurrent chunks of 8, restoring pre-lockdown permissions via \`channel.permissionOverwrites.set()\` in ~1.2s.
• **Verification & Raid Normalization:** Automatically restores verification level and raid protection state to their pre-lockdown baseline.
• **Database Flush:** Clears the temporary snapshot once all channels are verified healthy.`
      }
    ]
  },

  phishing: {
    id: 'phishing',
    label: 'Automated Phishing & Scam Shield',
    aliases: ['phishingshield', 'antiscam', 'fakegift', 'nitroshield'],
    title: 'Real-Time Anti-Phishing & Token Stealer Shield | <a:03_tick_circle:1565665642084827206>',
    description: 'High-speed regex domain classifier and token stealer neutralizer.',
    pages: [
      {
        pageTitle: 'Phishing Heuristics & Domain Spoofing Mitigations',
        content: `# ${getRandomHeadingGlyph()} Automated Threat Classifier (\`src/utils/phishingShield.js\`)
• **Domain Spoofing Interception:** Inspects lookalike domains mimicking Discord (e.g., \`discorcl\`, \`dlscord\`, \`discord-nitro-gift\`, \`steam-community\`).
• **Zero-Day Token Stealer Regex:** Detects browser credential snatchers, token grabber links, and fake Steam trade authorization traps.
• **Sub-Millisecond Wiretap:** Intercepts message packets inside \`messageCreate.js\` before members can click malicious URLs.
• **Immediate Neutralization:** Deletes malicious link in <1ms, applies a 1-hour timeout quarantine to the infected account, and dispatches an alert container to the security log channel.`
      }
    ]
  },

  captcha: {
    id: 'captcha',
    label: 'Graphic CAPTCHA & Math Verification',
    aliases: ['verify', 'mathcaptcha', 'graphiccaptcha'],
    title: 'Graphic CAPTCHA & Math Verification Engine | <a:03_tick_circle:1565665642084827206>',
    description: 'Canvas noise distortion and zero false-positive raid barrier.',
    pages: [
      {
        pageTitle: 'Algorithmic Noise & Distortion Verification',
        content: `# ${getRandomHeadingGlyph()} Graphic CAPTCHA Engine (\`src/utils/captchaEngine.js\`)
• **Canvas Noise Injection:** Generates high-entropy multi-colored distortion lines and dot clusters preventing OCR evasion.
• **Rotational Character Jitter:** Applies randomized degree rotation (-15° to +15°) to alphanumeric glyphs.
• **In-Memory TTL Cryptography:** Stores generated answers in multi-guild memory maps with automatic 5-minute expiration timers.
• **Interactive Modal Flow:** Members view the generated graphic challenge and submit solutions via Discord interactive text modals.`
      }
    ]
  },

  minigames: {
    id: 'minigames',
    label: 'Casino Minigames & Tournaments',
    aliases: ['blackjack', 'roulette', 'trivia', 'casinostats'],
    title: 'Casino Minigames & Server Economy Architecture | <a:03_tick_circle:1565665642084827206>',
    description: 'Interactive Components V2 casino card tables, roulette wheels, and trivia tournaments.',
    pages: [
      {
        pageTitle: 'Blackjack, Roulette & Trivia Mechanics',
        content: `# ${getRandomHeadingGlyph()} Minigames & Economy Suite (\`src/commands/minigames.js\`)
• **Blackjack Table:** Standard 52-card deck with Fisher-Yates shuffling, Ace valuation (1/11), interactive \`Hit\`, \`Stand\`, and \`Double Down\` Components V2 buttons, and 3:2 Natural 21 payouts.
• **European Roulette:** Provably fair wheel selection (numbers 0 through 36) supporting Red/Black (2x), Even/Odd (2x), Green Zero (14x), and Single Number (36x) bets.
• **Trivia Tournaments:** Multi-topic question bank rendered with 4 shuffled Discord action buttons and 25-second countdown timers.
• **Ledger Persistence:** Atomic wallet balance deduction, recorded tournament stats in SQLite, and Discord Cloud Backup synchronization.`
      }
    ]
  },

  studio: {
    id: 'studio',
    label: 'Container Studio & Forensic Audits',
    aliases: ['auditlogs', 'embedstudio', 'forensics'],
    title: 'Container Studio & Forensic Audit Logs Architecture | <a:03_tick_circle:1565665642084827206>',
    description: 'Visual container announcement builder and deep Gateway audit log inspection.',
    pages: [
      {
        pageTitle: 'Container Studio & Forensic Inspection',
        content: `# ${getRandomHeadingGlyph()} Container Studio & Forensic Audit Logs (\`src/commands/studio.js\`)
• **Interactive Studio Builder:** Allows staff to compose title, description, custom fields, and footers via Discord modals, with live ephemeral previews and persistent template storage on disk.
• **Forensic Audit Log Engine:** Direct Gateway API interrogation of \`GuildAuditLogs\` with member/executor filtering, action classifier mapping, and relative timestamp analysis.`
      }
    ]
  },

  athena: {
    id: 'athena',
    label: 'Athena AI Specialist & System Guide',
    aliases: ['guide', 'botguide', 'aiguide', 'neuralguide', 'ai_guide', 'athena_guide', 'ai'],
    title: 'Athena AI Specialist & System Guide Architecture | <a:03_tick_circle:1565665642084827206>',
    description: 'Dynamic codebase RAG, Damerau-Levenshtein typo correction, rolling thread memory, and 1-click action buttons.',
    pages: [
      {
        pageTitle: 'Dynamic Knowledge RAG & Typo Auto-Correction',
        content: `# ${getRandomHeadingGlyph()} 1. Dynamic Command Catalog Indexing (\`src/utils/botGuideKnowledge.js\`)
• **Autonomous Codebase RAG:** Dynamically introspects and indexes all 390+ live commands (1,440+ triggers across 25 suites), slash availability, parameter syntax, permissions, and subcommands directly from \`src/commands/loader.js\` and \`src/utils/commandDirectory.js\`.
• **Subsystem Deep Dockets:** Generates domain dossiers for complex subsystems (Security & Antinuke, AutoMod & Filters, Quarantine Isolation, Ticket Management, Voice Grid, Economy, Leveling).
• **Fuzzy Typo Auto-Correction (Damerau-Levenshtein Algorithm):**
  • Automatically intercepts misspelled command names (e.g. \`!athena how to use rnkthme\`, \`tcikets\`, \`atninuke\`, \`qrmanager\`, \`vcdrg\`).
  • Calculates transposition and edit distance against the command index; immediately matches and injects the canonical command definition and exact syntax into the retrieval-augmented generation (RAG) context.

# 2. Clearance-Aware Adaptive Guidance
• **Role Tier Cross-Examination:** Resolves caller's authorization tier (Server Owner, Extra Owner, Admin Tier, Mod Tier, Public Member).
• **Adaptive Synthesized Instructions:** Automatically alerts members if elevated clearance (like Administrator or Extra Owner) is mandatory before attempting execution, preventing unauthorized privilege escalation confusion.
• **Prefix-First Formatting:** Formats guidance with clean Discord markdown code blocks (\`!command <arg>\`) prioritizing the server's configured prefix while detailing slash command alternatives (\`/command\`).`
      },
      {
        pageTitle: 'Conversational Memory, Thread Expiry & Streaming Telemetry',
        content: `# ${getRandomHeadingGlyph()} 1. Multi-Turn Conversational Thread Memory
• **Session State Preservation (\`athenaSessions\` Map):** Scopes multi-turn conversational context to \`channelId_userId\`. Users can ask natural follow-up questions (e.g., "how do I add a bypass for that?", "give me a button for that") without repeating the original command context.
• **Rolling 10-Minute Expiry (Sliding TTL):** Every turn updates \`expiresAt = Date.now() + 10 * 60 * 1000\`.
• **Garbage Collection Sweep:** Automatically evicts expired sessions from memory to guarantee zero heap degradation.

# 2. Live Thinking Telemetry & Multi-Tier AI Cascade (\`src/utils/ai.js\`)
• **Live Progress Counter:** Emits a live-updating thinking banner with elapsed execution time (\`Thinking... (1.2s)\`) keeping users informed during external AI API processing.
• **Google Gemini 3.8 Flash Flagship Pipeline:** Primary engine utilizing Google Generative Language REST \`system_instruction\` schema with relaxed cybersecurity moderation for technical bot administration.
• **Cascade Fallback Matrix:**
  • Tier 1: \`gemini-3.8-flash\`
  • Tier 2: Resilient neural edge failover responding in <3s.`
      },
      {
        pageTitle: 'One-Click Action Buttons & On-Demand Interactive Components',
        content: `# ${getRandomHeadingGlyph()} 1. Interactive Action Buttons (\`style: 2\`)
• **Strict Palette Compliance:** Every generated button strictly enforces Discord Secondary style (\`style: 2\`, grey), with literally no color.
• **Domain Action Synthesis:** Automatically generates executable grey action buttons for queried commands:
  • \`ranktheme\`: 1-Click buttons to preview and switch between Anime, Cyberpunk, and Hogwarts themes.
  • \`ticket\`: 1-Click launch of the interactive Ticket Panel Manager.
  • \`security\` / \`antinuke\`: 1-Click security overview dashboard.
  • \`automod\`: 1-Click interactive AutoMod configuration toggle.
  • \`quarantine\`: 1-Click quarantine deployment wizard.
• **Proactive Invitation Protocol:** Informs users that interactive action buttons are attached and explicitly invites them to request custom buttons for any sub-feature.

# 2. On-Demand Custom Button Generator (\`detectRequestedButton\`)
• **Natural Language Intent Parsing:** Scans user prompts and follow-up replies for button requests (e.g., "give me a button for anime theme", "make a button to configure antinuke", "add a button to check security").
• **Dynamic Component Synthesis:** On-the-fly component generator creates and binds the exact requested action buttons directly to the response container.
• **Component Execution Pipeline (\`handleAthenaGuideButtons\` in \`src/commands/athena.js\`):** Directly validates caller permissions before executing database mutations, launching modals, or toggling subsystems.`
      }
    ]
  },

  aiannounce: {
    id: 'aiannounce',
    label: 'AI Announcement Studio & Neural Pipeline',
    aliases: ['aian', 'smartannounce', 'studioannounce', 'ai_announcement', 'aiannouncement'],
    title: 'AI Announcement Studio & Neural Pipeline Architecture | <a:03_tick_circle:1565665642084827206>',
    description: 'Autonomous natural language speech enhancement, custom emoji & raw ID synthesis, Components V2 live preview studio, and broadcast dispatching.',
    pages: [
      {
        pageTitle: 'Human-Speech Error Resilience & Natural Language Ingestion',
        content: `# ${getRandomHeadingGlyph()} 1. Human-Speech Error Resilience & Natural Language Ingestion (\`src/commands/aiannounce.js\`)
• **Casual Speech & Typo Normalization:** Ingests unrefined, brief, or typo-ridden human prompts (e.g. *"game night at 8pm ist bring snax and drinks, use emoji id 1557841381630681106 for bullets"*).
• **Neural Prompt Refinement:** Transmits prompt through Google Gemini 3.8 Flash High intelligence engine, enhancing structure, grammatical flow, and tone while faithfully preserving all facts, dates, times, and participant instructions.
• **Discord Grey Subtext Post-Processing (\`cleanAnnouncementBody\`):**
  • Automatically prefixes every body line with \`-# \` to render Discord's modern grey subtext typography.
  • Dynamically converts emphasized phrases, dates, and roles into bold underlines: \`**__Time: 8:00 PM IST__**\`.
  • Strips raw markdown hashes (\`#\`, \`##\`) and square brackets from content lines to guarantee uniform aesthetic presentation.`
      },
      {
        pageTitle: 'Custom Emoji Resolution & Raw ID Synthesis Engine',
        content: `# ${getRandomHeadingGlyph()} 1. Custom Emoji & Numerical ID Extraction (\`resolveCustomEmojiIds\`)
• **Raw Emoji ID Extraction:** Users can supply raw 18–19 digit Discord snowflake IDs directly in the prompt (e.g. \`use emoji id 1557841381630681106 for bullets\` or \`use 1557841381630681107 in heading\`).
• **Live Guild & Client Cache Lookup:** Athena evaluates numerical IDs against \`client.emojis.cache.get(id)\` and \`guild.emojis.cache.get(id)\`:
  • Resolves whether the emoji is animated (\`<a:name:id>\`) or static (\`<:name:id>\`).
  • Formats the full Discord emoji token so the client renders it natively without broken text strings.
• **Heading vs. Bullet Custom Emoji Placement:**
  • If a title/heading emoji is designated, the AI strictly embeds it in the announcement title.
  • If a bullet emoji is designated, the AI applies that exact emoji at the beginning of each bullet item.
• **Zero-Native-Emoji Enforcement:** Automatically strips Discord native unicode emojis to maintain pristine Athena Prime brand compliance.`
      },
      {
        pageTitle: 'Components V2 Interactive Studio Controls & Broadcast Dispatcher',
        content: `# ${getRandomHeadingGlyph()} 1. Ephemeral Components V2 Live Studio Preview (\`buildAnnouncementStudioContainer\`)
• **Interactive Preview Mode:** Generates a real-time Components V2 container (\`type: 17\`) showing the announcement exactly as members will see it before anything is dispatched.
• **Target Channel Dropdown Selector:** Interactive \`ChannelSelectMenuBuilder\` configured for \`GuildText\` and \`GuildAnnouncement\` channels, allowing staff to route broadcasts with 1 click.
• **Broadcast Mention Mode Selector:** Dedicated \`StringSelectMenuBuilder\` allowing instant toggles between:
  • \`Silent (No Mention)\` — Clean message drop without pings.
  • \`@here (Online Members)\` — Pings active channel members.
  • \`@everyone (All Members)\` — Server-wide notification.
• **Full In-Flight Manual Modals:** Staff can edit Title, Body, Footer, or Media/Banner URLs at any point before dispatching.

# 2. Discord Payload Display Limit Budgeting & Safe Dispatching
• **4,000-Character Display Ceiling Protection:** Discord enforces a strict 4,000 character limit across all displayable text components combined.
• **Dynamic Budget Allocation:** Calculates fixed header, controls, and footer length and dynamically caps body text to stay strictly $\\le 3,800$ characters via \`sanitizeCV2Payload\`.
• **Atomic Broadcast Dispatch:** Posts the finalized announcement container to the target channel with mention bitfield elevation and auto-deletes the preview studio.`
      }
    ]
  }
,

  welcome: {
    id: 'welcome',
    label: 'Welcome, Leave & Dynamic Placeholders',
    aliases: ['welcomer', 'greet', 'leave', 'farewell', 'placeholders', 'membercount', 'welcome_engine'],
    title: 'Welcome, Leave & Dynamic Placeholder Engine | <a:03_tick_circle:1565665642084827206>',
    description: 'Autonomous join greetings, departure dispatch, CV2 container formatting, and multi-token variable resolution.',
    pages: [
      {
        pageTitle: 'Dynamic Variable Interpolation & Full Placeholder Suite',
        content: `# ${getRandomHeadingGlyph()} Dynamic Variable Interpolation Engine (resolvePlaceholders)
Athena Prime features a high-performance, multi-token variable resolution engine in \`src/commands/welcome.js\` that dynamically injects real-time guild and member metadata into greeting messages, embeds, and auto-replies.

### Supported Placeholder Matrix
• **Member Count Tokens:**
  - \`{membercount}\`, \`{member_count}\`, \`{members}\`, \`{count}\`, \`{server.membercount}\` — Injects live guild member total (e.g. \`142\`).
• **Ordinals & Milestones:**
  - \`{ordinal}\`, \`{ordinal_count}\`, \`{ordinal_membercount}\` — Injects formatted join ordinal (e.g. \`1st\`, \`2nd\`, \`3rd\`, \`142nd\`).
• **User Identification Tokens:**
  - \`{user}\`, \`{member}\` — Injects user mention \`<@id>\` or customizable Markdown profile link (\`[User](https://discord.com/users/id)\`).
  - \`{mention}\`, \`{usermention}\`, \`{user.mention}\` — Injects literal user ping \`<@id>\`.
  - \`{username}\`, \`{user.username}\`, \`{name}\` — Clean sanitized username.
  - \`{displayname}\`, \`{nickname}\`, \`{nick}\` — Server nickname or display name.
  - \`{tag}\`, \`{usertag}\`, \`{user.tag}\` — Full Discord tag.
  - \`{userid}\`, \`{user.id}\`, \`{id}\` — Raw Discord snowflake ID.
  - \`{avatar}\`, \`{user.avatar}\`, \`{useravatar}\` — Direct CDN avatar URL.
• **Account & Join Chronology:**
  - \`{created}\`, \`{created_at}\`, \`{user.created_at}\` — Discord relative timestamp for account age (<t:timestamp:R>).
  - \`{joined}\`, \`{joined_at}\`, \`{user.joined_at}\` — Discord relative timestamp for guild join date (<t:timestamp:R>).
• **Guild & Server Metadata:**
  - \`{server}\`, \`{guild}\`, \`{servername}\`, \`{server.name}\` — Guild name.
  - \`{serverid}\`, \`{server.id}\`, \`{guildid}\` — Guild snowflake ID.
  - \`{server.icon}\`, \`{servericon}\`, \`{guild.icon}\` — Direct CDN guild icon URL.
  - \`{owner}\`, \`{server.owner}\`, \`{guild.owner}\` — Server Owner mention.
  - \`{ownerid}\`, \`{server.owner_id}\` — Server Owner snowflake ID.
  - \`{boosts}\`, \`{boost_count}\`, \`{server.boosts}\` — Total server boost count.
  - \`{tier}\`, \`{server.tier}\` — Nitro boost tier level.
  - \`{roles}\`, \`{rolecount}\` — Total active roles in guild.
  - \`{channels}\`, \`{channelcount}\` — Total active channels in guild.`
      },
      {
        pageTitle: 'Welcome & Leave Architecture & Deliverability',
        content: `# ${getRandomHeadingGlyph()} Welcome & Leave Dispatch Architecture (src/commands/welcome.js)
• **Event Gateways:**
  - Join triggers in \`guildMemberAdd\` immediately dispatch \`sendWelcomeMessage(member)\`.
  - Departure triggers in \`guildMemberRemove\` immediately dispatch \`sendLeaveMessage(member)\`.
• **Resilient Channel Fetching:**
  - Uses \`guild.channels.cache.get(id) || await guild.channels.fetch(id)\` to eliminate silent drops caused by cold channel caches or bot restarts.
• **Dual Layout Architecture (Content + Embed):**
  - **Top Text (message):** Standalone plaintext header rendered above the card.
  - **Embed Construction (buildWelcomeEmbed):** Fully customizable author, title, description, thumbnail, large media (GIF & MP4 conversion), server accent theme integration (via !accent), footer text, and footer icons.
• **Universal Media & Pinterest Pipeline:**
  - Full support for direct Pinterest links (\`pin.it\` and \`pinterest.com/pin/...\`). Athena automatically scrapes the master uncompressed image resolution for Large Image, Thumbnail, Author Icon, and Footer Icon.
  - Automatically converts uploaded MP4 videos into animated looping Discord GIFs via \`convertMp4ToGif\` and re-hosts them securely on Discord CDN via \`uploadGifToDiscord\`.
• **Auto-Reply Integration (src/commands/trigger.js):**
  - All auto-responders and trigger keyword replies dynamically parse the full placeholder suite on invocation. Supports direct Pinterest links for automated response images and GIFs.`
      }
    ]
  }
,
  synced_gif_hud: {
    id: 'synced_gif_hud',
    label: 'Synced Looping Animated GIF HUDs & Progress Bars',
    aliases: ['gifhud', 'canvasbanner', 'progressbar', 'gifprogress', 'animatedhud', 'sleekbar', 'warroom'],
    title: '1024x512 Sci-Fi War Room Animated GIF HUD Architecture | <a:03_tick_circle:1565665642084827206>',
    description: '1024x512 cyberpunk war room control deck 8-frame looping GIF engine with electric plasma oscillating sine wave progress bars across all tracking & security commands.',
    pages: [
      {
        pageTitle: 'Looping GIF Architecture & Canvas Rendering Pipeline',
        content: `# ${getRandomHeadingGlyph()} Dynamic Looping Animated GIF Engine (generateCommandStatusBanner)
Athena Prime features a specialized real-time 8-frame animated GIF generation engine in \`src/utils/canvasCards.js\` modeled after the ultra-sleek 1024x512 Athena Global Defense War Room Control Center.

### Under-The-Hood Mechanics:
• **War Room Command Base Plate (1024x512):** Built upon high-fidelity tactical holographic deck art (\`src/assets/hud_war_room_plate.jpg\`) with translucent cyber glass console overlay (\`roundRect(242, 82, 616, 250, 12)\`).
• **Rotating Avatar Reticle:** Features dual concentric neon radar borders at \`(cx: 138, cy: 177, r: 50)\` with 12 rotating HUD degree tick marks that dynamically rotate each frame (\`rotAngle = (f / numFrames) * Math.PI * 2\`).
• **Dynamic Badge Pill with Chevrons:** Displays high-priority status with chevron brackets (\`>>>\`) and electric accent border glow.
• **Dual-Harmonic Electric Plasma Sine Wave:**
  - The progress bar (\`barX: 255, barY: 202, barW: 580, barH: 26\`) is drawn directly onto each frame of the canvas before compilation.
  - Multi-harmonic trigonometric sine waves (\`Math.sin(relX * 0.05 + phi * 2) * 5.5\` + \`Math.cos(relX * 0.04 - phi * 1.5) * 4.5\`) create authentic oscillating energy currents through the plasma bar.
  - Features an oscillating plasma head orb and lens flare that sweeps seamlessly along the active fill position.
• **Three Dynamic Metric Chips:** Bottom HUD chips dynamically display real-time live metrics and operational values.
• **Two-Pass FFmpeg Optimization:**
  - Compiles 8 frames using \`palettegen=stats_mode=diff\` with custom Bayer dithering (\`paletteuse=dither=bayer:bayer_scale=3\`) via \`ffmpeg-static\`.
  - Delivers crystal-clear 1024x512 looping animations in ~1.2s without external API rate limits.
• **Components V2 Media Gallery Integration:**
  - Seamlessly embedded in Discord Components V2 (\`type: 12\`) referencing local attachments (\`attachment://filename.gif\`).`
      },
      {
        pageTitle: 'Synced Command Matrix & Real-Time Tracking Integration',
        content: `# ${getRandomHeadingGlyph()} Real-Time Synchronized Command Matrix
The 1024x512 War Room animated GIF HUD with in-GIF electric progress bar is implemented across all 9 core commands with tracking or configurable parameters:

### 1. Whitelist Overview & Clearance (!whitelist / !wl)
• **File:** \`wl_banner.gif\` & \`wl_access.gif\`
• **Metrics Tracked:** Total whitelisted users and roles vs 25 trusted cap; individual member whitelisted category counts vs total defense categories.
• **In-GIF Progress Bar:** Dynamically shifts from red (untrusted) to cyber green/cyan (#00ff88) as permissions are granted.

### 2. Security Firewall Status (!security / !ss)
• **File:** \`sec_status.gif\`
• **Metrics Tracked:** Active defense modules vs total 34 modules, member hierarchy gate (200 threshold), and threat events blocked.
• **In-GIF Progress Bar:** Indicates total shield integrity and real-time firewall defense health.

### 3. Trigger Response Matrix (!trigger / !trig)
• **File:** \`trigger_banner.gif\`
• **Metrics Tracked:** Server trigger count vs 50-slot capacity, global network auto-responses, and synchronization state.
• **In-GIF Progress Bar:** Visualizes server trigger memory capacity and slot allocation.

### 4. AutoMod Heuristic Matrix (!automod)
• **File:** \`automod_banner.gif\`
• **Metrics Tracked:** 10 core heuristic filters (AI Toxicity, Mentions, Anti-Flood, Anti-Link, Invites, Word Filter, Big Fonts, Selfbot, Hidden URLs, File Check), active bypass count, and honeypot timeout.
• **In-GIF Progress Bar:** Visualizes server heuristic filter armor integrity.

### 5. Server Threat Audit (!scanserver / !scan)
• **File:** \`scan_banner.gif\`
• **Metrics Tracked:** Verified safe bots vs total server bots, high-risk human administrators, and dangerous onboarding prompt roles.
• **In-GIF Progress Bar:** Indicates server threat verification ratio.

### 6. Infraction Tracker HUD (!warnings / !warn)
• **File:** \`warn_banner.gif\`
• **Metrics Tracked:** Active warnings on disk vs server escalation threshold (!maxwarnings), punishment escalation (quarantine/timeout).
• **In-GIF Progress Bar:** Visualizes disciplinary strike meter from clean green to punishable crimson.

### 7. Security Diagnostics & Health (!health / !audit)
• **File:** \`health_banner.gif\`
• **Metrics Tracked:** Global server health score (0-100%), core permissions clearance (8/8), audit socket round-trip latency (ms).
• **In-GIF Progress Bar:** Dynamic server health meter with real-time diagnostics.

### 8. Anti-Raid Panic Mode (!raidmode)
• **File:** \`raid_banner.gif\`
• **Metrics Tracked:** Lockdown engagement level, join-velocity auto-shield threshold and window, isolated accounts in quarantine.
• **In-GIF Progress Bar:** Visualizes server intrusion lockdown posture.

### 9. Quarantine Containment Manager (!qrmanager status)
• **File:** \`qr_banner.gif\`
• **Metrics Tracked:** 4/4 containment components (Quarantine Role, Category, Text Channel, Voice Chamber).
• **In-GIF Progress Bar:** Visualizes quarantine setup completeness and readiness.`
      }
    ]
  },

  tts_voices: {
    id: 'tts_voices',
    label: 'AI & Celebrity TTS Voices Engine',
    aliases: ['tts', 'voice', 'voices', 'celebritytts', 'speech', 'donaldtrump', 'modi', 'michaeljackson'],
    title: 'AI & Celebrity Text-To-Speech (TTS) Voice Engine | <a:03_tick_circle:1565665642084827206>',
    description: 'Zero-latency multi-celebrity and character voice transformation engine with real-time acoustic DSP filtering and instant VC streaming.',
    pages: [
      {
        pageTitle: 'Voice Directory & Command Syntax',
        content: `# ${getRandomHeadingGlyph()} AI & Celebrity Voice Directory & Syntax
Athena Prime includes a built-in voice transformation suite featuring world leaders, global pop icons, and iconic characters:

### Celebrity & Character Roster:
• **Donald Trump (\`trump\`):** Resonant baritone, punchy cadence, aggressive pitch modulation.
• **Narendra Modi (\`modi\`):** Deliberate tempo, harmonic overtone richness, rhythmic inflection.
• **Barack Obama (\`obama\`):** Measured cadence, baritone warmth, signature rhythmic pauses.
• **Michael Jackson (\`mj\`):** High tenor, 6.2Hz rapid signature vibrato, expressive presence.
• **Taylor Swift (\`taylor\`):** Bright crystal acoustic presence, airy tone, rhythmic warmth.
• **Ariana Grande (\`ariana\`):** High soprano, gentle airy modulation, extended harmonic lift.
• **Sabrina Carpenter (\`sabrina\`):** Warm conversational modern pitch, crisp acoustic articulation.
• **Justin Bieber (\`bieber\`):** R&B melodic cadence, subtle vibrato, tenor resonance.
• **Elon Musk (\`elon\`):** Fast cadence, thoughtful pauses, tech-pitch modulation.
• **Darth Vader (\`vader\`):** Deep sub-bass growl, mechanical flanger, heavy resonance.
• **Chipmunk (\`chipmunk\`):** Ultra-high pitch shift (+8.5 semitones), energetic tempo boost.
• **Demon / Monster (\`demon\`):** Dual-pitch sub-octave growl (-9.5 semitones) with demonic chorus.
• **Robot / Cyber (\`robot\`):** 40Hz square-wave robotic flanger with synthetic vocoder tone.
• **Ghost / Spectral (\`ghost\`):** Ethereal tremolo, resonant echo, spatial spectral shimmer.

### Command Usage:
• **Interactive Directory:** \`!tts voices\` — View all celebrity & character options in a Components V2 gallery.
• **Set Default Voice:** \`!tts voice <name>\` (e.g. \`!tts voice trump\` or \`!tts voice mj\`).
• **Reset to Standard:** \`!tts voice default\` — Restores neutral delivery.
• **On-The-Fly Shortcut:** \`!tts <voice> <msg>\` (e.g. \`!tts trump We have the best server\` or \`!tts mj Shamone he he\`).
• **Voice Channel Auto-TTS:** \`!tts autovc\` — Automatically reads all typed messages in current VC.`
      },
      {
        pageTitle: 'Audio DSP Pipeline & Architecture',
        content: `# ${getRandomHeadingGlyph()} Under-The-Hood Audio DSP Architecture
Unlike slow third-party web scrapers that face rate-limits and 30-second queues, Athena Prime uses a localized high-performance DSP audio pipeline in \`src/utils/ttsVoiceEngine.js\`:

### Execution Pipeline:
1. **Base Speech Synthesis:** Generates high-fidelity base speech stream using localized language accent matching.
2. **Audio DSP Filtering via FFmpeg:**
   - Feeds raw audio through custom \`-af\` filterchains using \`ffmpeg-static\`.
   - Modulates pitch via \`asetrate=r*X\`, restores tempo with \`atempo=1/X\`.
   - Applies custom 3-band parametric acoustic EQ (\`equalizer=f=...:t=q:w=...:g=...\`).
   - Introduces dynamic vibrato (\`vibrato=f=...:d=...\`), flange choruses, and spectral pitch-shifters.
3. **Sub-120ms Execution Speed:**
   - Synthesizes and filters full speech clips in 80ms - 150ms.
   - Piped directly into Discord voice via \`@discordjs/voice\` AudioResource without disk thrashing.
4. **100% Uptime & Independence:**
   - Completely immune to API outages, external token exhaustion, or third-party downtime.`
      }
    ]
  },

  advanced_triggers: {
    id: 'advanced_triggers',
    label: 'Advanced Trigger & Automation Engines',
    aliases: ['triggers', 'trigger', 'autoresponder', 'ar', 'bounty', 'ghosttrigger', 'clocktrigger'],
    title: 'Advanced Next-Gen Trigger & Automation Systems | <a:03_tick_circle:1565665642084827206>',
    description: 'Autonomous trigger word responder matrix, 4 advanced automation engines, emoji synergy, emergency mirroring, and dual-interface setup.',
    pages: [
      {
        pageTitle: 'The 4 Advanced Trigger Engines',
        content: `# ${getRandomHeadingGlyph()} The 4 Advanced Trigger Automation Engines
Athena Prime expands traditional auto-responders into an intelligent automation network with 4 specialized execution modules:

### 1. Ghost / Self-Destruct Triggers (\`ghost:<seconds>\`)
• **Mechanics:** Once invoked in chat, the trigger response auto-deletes itself cleanly after a specified number of seconds without leaving chat clutter.
• **Syntax:** \`!trigger create secret | This self-destructs! | ghost:10\`
• **Use Cases:** Temporary notices, event passwords, ephemeral game hints.

### 2. Bounty XP Rewards (\`xp:<amount>\` & \`maxclaims:<limit>\`)
• **Mechanics:** First user (or first N users) to trigger the keyword receives instant XP deposited into their Athena profile. Tracks claimed IDs on disk to prevent double-claiming.
• **Syntax:** \`!trigger create trivia | Correct! Claim your prize! | xp:50 maxclaims:5\`
• **Use Cases:** Scavenger hunts, server trivia, hidden Easter eggs.

### 3. Time / Clock Variant Triggers (\`time:<daypart>\`)
• **Mechanics:** Evaluates current Indian Standard Time (IST) / server clock. Only triggers during specified dayparts: \`morning\` (5am-12pm), \`day\` (12pm-5pm), \`night\` (5pm-5am), or \`weekend\` (Saturday/Sunday).
• **Syntax:** \`!trigger create gm | Good morning sunshine! | time:morning\`

### 4. Tier & Audience Adaptive Triggers (\`audience:<tier>\`)
• **Mechanics:** Dynamically inspects the invoking member's permissions, roles, and server tenure:
  - \`newbie\` (accounts under 7 days in server)
  - \`booster\` (Server Boosters holding nitro role)
  - \`staff\` (Moderator, Admin, Extra Owner clearance)
• **Syntax:** \`!trigger create perks | Booster exclusive perks unlocked! | audience:booster\``
      },
      {
        pageTitle: 'Dual-Action Synergy, Mirroring & Access Clearance',
        content: `# ${getRandomHeadingGlyph()} Dual-Action Emoji Reactions & Emergency Escalation
Beyond automated message dispatch, Athena Prime supports cross-action synergy:

### Dual-Action Emoji Reaction Synergy
• **Mechanics:** Automatically adds a custom or unicode emoji reaction to the user's triggering message in addition to sending the configured text/embed response.
• **Direct Command:** \`!trigger react <keyword> <emoji | none>\`
• **Creation Syntax:** \`!trigger create gg | Well played! | reaction:<a:03_tick_circle:1565665642084827206>\`

### Staff Alert & Channel Mirroring (Emergency Triggers)
• **Mechanics:** When specific keywords (e.g., raid, alert, exploit, bug) are detected, Athena simultaneously mirrors an alert with user tag, channel link, and context to a secure staff escalation channel.
• **Direct Command:** \`!trigger mirror <keyword> <#channel | none>\`
• **Creation Syntax:** \`!trigger create alert | Staff notified! | mirror:#mod-logs\`

### Removal Access Clearance & Security
• **Strict Role Clearance:** In accordance with Athena's Zero-Trust architecture, trigger deletion (\`!trigger delete\`) and wiping (\`!trigger clearall\`) are strictly restricted to **Server Admins**, **Extra Owners**, and the **Server Owner**.
• **Simple Fast Syntax:**
  - Simple creation: \`!trigger create <match> | <response>\`
  - Direct shortcut: \`!trigger <match> | <response>\`
  - Interactive Dashboard: \`!trigger\` (or \`!trig\`) with synced looping animated GIF HUD and sleek capacity progress bar.`
      }
    ]
  }

};

export const DETAILED_COMMANDS = {
  trigger: {
    name: 'trigger',
    aliases: ['trig', 'autorespond', 'customresponse'],
    category: 'Automation & Utilities',
    clearance: 'Public (View/Test) / Extra Owner (Create/Delete/Clear)',
    syntax: '!trigger / !trigger create <match> | <response> / !trigger delete <match> / !trigger react <match> <emoji> / !trigger mirror <match> <#channel>',
    purpose: 'Interactive server trigger word responder dashboard with sleek Components V2 UI, capacity progress bar, and 4 advanced automation modules.',
    architecture:
`• **Interactive Trigger Matrix Dashboard:**
  - Modern Components V2 UI featuring real-time capacity progress meter and server trigger count vs 50-slot limit.
  - Live status tracking server triggers, global network auto-responses, and synchronization status.
• **Simple Usual Setup Syntax:**
  - Fast creation: \`!trigger create <match> | <response>\` (e.g., \`!trigger create hello | Hello {user}, welcome to {server}!\`).
  - Direct shortcut: \`!trigger <match> | <response>\`.
  - Quick delete: \`!trigger delete <match>\` (Restricted to Server Admins & Extra Owners).
• **The 4 Advanced Trigger Engines:**
  - **Ghost / Auto-Destruct (\`ghost:<seconds>\`):** Automatically purges response after N seconds to prevent channel spam.
  - **Bounty XP Rewards (\`xp:<amount>\` & \`maxclaims:<limit>\`):** Awards dynamic XP to the first N users who trigger the response.
  - **Time / Clock Variant (\`time:<morning|day|night|weekend>\`):** Daypart-dependent response matching current server clock.
  - **Audience & Tier Adaptive (\`audience:<newbie|booster|staff>\`):** Personalizes responses based on user tenure, booster status, or staff tier.
• **Dual-Action Emoji Reaction Synergy (\`reaction:<emoji>\`):** Reacts with custom/unicode emoji on the triggering message while responding.
• **Staff Mirroring (\`mirror:<#channel>\`):** Escalates emergency keywords directly to staff channels in real time.`,
    example: '!trigger create rules | Please read our rules in {channel}! | ghost:15'
  },

  whitelist: {
    name: 'whitelist',
    aliases: ['wl', 'wlist'],
    category: 'Security & Antinuke Defense',
    clearance: 'Server Owner / Extra Owner',
    syntax: '!whitelist / !wl / !wl <user|role> / !unwl <user|role> / !wlist',
    purpose: 'Interactive Whitelist Defense Matrix dashboard with sleek Components V2 interface, permission category clearance, and custom action limits.',
    architecture:
`• **Interactive Whitelist Defense Matrix:**
  - Modern Components V2 UI featuring real-time clearance meter and trusted entity counters.
  - Overview panel tracks total whitelisted users and roles against the 25 trusted cap (\`totalWl / 25\`).
  - Access clearance panel tracks individual user/role category clearance (\`enabledCategories / totalCategories\`).
• **Granular Action & Module Whitelisting:**
  - Whitelist specific entities for specific modules (e.g., Channel Protection, Role Protection, Mass Ban, Bot Add).
  - Supports custom action limits (e.g., allow up to 5 bans per hour without tripping antinuke threshold).
• **Database-Backed ID Resolution:**
  - Whitelists are stored strictly by Discord Snowflake ID in SQLite, immune to display name spoofing or role renaming.`,
    example: '!whitelist'
  },

  security: {
    name: 'security',
    aliases: ['ss'],
    category: 'Security & Antinuke Defense',
    clearance: 'Server Owner / Extra Owner',
    syntax: '!security enable all / !security disable all / !security status / !security records',
    purpose: 'The master unbypassable command to deploy 100% bulletproof antinuke defense across the server in one single command.',
    architecture:
`• **The Fast, One-Click Method (!security enable all):** You do NOT need to manually configure channels or individual settings. Running "!security enable all" turns on ALL server defenses simultaneously in a single automated sequence:
  1. Creates and binds persistence backup roles ("Athena Unbypassable", "Athena Firewall") to Athena with Administrator privileges so rogue admins cannot remove or strip her permissions.
  2. Creates and deploys "#athenas-dashboard" with real-time status and interactive module toggles.
  3. Binds and activates "#security-logs" for forensic audit trails.
  4. Activates ALL 34 antinuke modules (Anti-Ban, Anti-Kick, Anti-Channel Delete/Create/Update, Anti-Role Delete/Create/Update, Anti-Bot Add, Anti-Webhook, Anti-Member Purge, Anti-Linked Role, Anti-Vanity Stealer, Anti-Soundboard, etc.).
  5. Turns on 100% zero-tolerance defenses: threshold 1, instant single-shot ban punishment, anti-invite, anti-link, anti-spam, and AI toxicity/doxxing shields.
• **Sub-1ms Single-Hit Killshot (Raw TLS + H2) Pre-Emption:**
  • Pre-connected 12-socket raw kernel TLS pool to Discord executes a single-shot "rawBan" (PUT /bans) with zero role-strip latency overhead, immediately terminating nuke bots before their second request can settle.
• **Intelligent Zero-Duplicate Damage Repair:**
  • Synchronous atomic deduplication locks ("queued", "inFlight", "restored", "pendingSelfCreates") prevent creating double channels or roles or racing Athena's own restorations.
  • Two-phase topological repair: Categories reconstructed first, then child channels linked to their respective categories by ID or name fallback.
  • Exact rawPosition preserved and locked via setPosition without misplacing channels in the tree.
  • Post-attack reconciliation pass ("reconcileGuildStructure") guarantees 100% channel parentage and hierarchy integrity.
• **6 Advanced Hardening Upgrades:**
  1. **Hostile Elimination API Priority:** 100% of Discord REST rate limits are strictly reserved for single-shot \`rawBan\`. Zero restorations run during an active attack so rate limits are never exhausted on restorations before eliminating the attacker.
  2. **Coordinated Multi-Account Burst Auto-Lockdown:** 2-second global sliding window across all untrusted users triggers an instant emergency server lockdown if multiple accounts attempt coordinated single destructive actions.
  3. **Cascade Bot Inviter Punishment:** Automatically bans the member or rogue admin who invited an unauthorized rogue bot.
  4. **Parallel Role Member Restoration:** Infrastructure snapshots back up member role assignments and restore them in parallel batches alongside permissions.
  5. **Strict 3-Tier Restoration Ordering:** Restores Roles FIRST, Categories SECOND, and Channels THIRD.
  6. **Instant Vanity URL Sniping Guard:** Detects and immediately reclaims compromised vanity URLs upon unauthorized modifications.
• **Prerequisites:**
  • Athena's highest role must be placed among the Top 3 highest roles in Discord Server Settings (Role Hierarchy) so she can override rogue admin actions.
  • Must be executed by the Server Owner, Extra Owner, or Bot Owner. (Server requires 200+ members; Bot Owners bypass).
• **Whitelist Staff:** Grant trusted staff immunity using "!whitelist @user", "!whitelist @role", or "!botwhitelist add <bot_id>".
• **Status & Live Incident Records:** Type "!security status" (or "!ss") at any time to verify active shields, or "!security records" (or "!security live") to review the live telemetry incident log.`,
    example: '!security enable all'
  },

  antinuke: {
    name: 'antinuke',
    aliases: ['an', 'anti-nuke'],
    category: 'Security & Antinuke Defense',
    clearance: 'Server Owner / Extra Owner',
    syntax: '!security enable all / !security status',
    purpose: 'Autonomous zero-day exploit and antinuke defense engine.',
    architecture:
`• **Enabling Antinuke:** Enabled directly via "!security enable all". Running "!security enable all" turns on all 34 antinuke modules and safeguards the server against all nuke vectors.
• **First-Action Neutralization (Stopping Nuke Bots Before 2nd Action):**
  • WebSocket audit log ring buffer delivers 0ms executor identification without REST request lag.
  • Single-shot \`rawTlsSendBan\` (\`PUT /bans\`) executes over 12 pre-connected raw kernel TLS sockets (no role-strip delay), neutralizing rogue nuke bots before a second action can complete.
• **5 Advanced Hardening Upgrades:**
  1. API Rate Limit Hostile Strike Priority (eliminating the attacker takes 100% priority; restorations pause until the attacker is neutralized).
  2. Multi-Account Burst Protection (2-second global sliding window triggering emergency lockdown).
  3. Cascade Bot Inviter Punishment (automatically bans the member who invited a rogue bot).
  4. Parallel Role Member Restoration (restores assigned members alongside role permissions).
  5. Strict 3-Tier Queue Ordering (Roles 1st, Categories 2nd, Channels 3rd).
  6. Vanity URL Sniping Guard (instant automatic reclaim upon unauthorized modification).
• **Intelligent Damage Repair Matrix:**
  • Continuous live infrastructure snapshots track ground truth channel structures, parent categories, and role states.
  • Synchronous deduplication guarantees zero double channels or roles.
  • Categories restored first, then child channels placed into respective parent categories and locked at exact positions.
• **Unbypassable Persistence Roles ("Athena Unbypassable" & "Athena Firewall"):**
  • Self-healing loop intercepts deletion or permission stripping in sub-1ms, instantly re-creating roles with Administrator and banning attackers.`,
    example: '!security enable all'
  },

  raidmode: {
    name: 'raidmode',
    aliases: ['raid', 'rm'],
    category: 'Security & Antinuke Defense',
    clearance: 'Extra Owner',
    syntax: '!raidmode [on|off|auto on|auto off|auto threshold <num>|auto window <sec>]',
    purpose: 'Unified Server Raid Defense Matrix with sleek Components V2 status panel, manual lockdown control, and automated join-velocity burst detection.',
    architecture:
`• **Interactive Raid Defense Matrix:**
  - Modern Components V2 status panel displaying real-time lockdown posture and auto-shield states.
  - Live telemetry tracking burst velocity threshold, auto-shield status, and quarantined intruder count.
• **Manual Raid Lockdown (!raidmode on):**
  1. Sets server raid mode to active in SQLite database.
  2. Snapshots current server verification level.
  3. Elevates Discord server verification level to 4 (VERY_HIGH - Phone Verified Required) to stop disposable bot accounts immediately.
  4. Automatically isolates and quarantines all incoming joiners.
• **Lockdown Deactivation (!raidmode off):**
  1. Reverts server raid mode to standby.
  2. Restores pre-raid baseline verification level from database.
  3. Triggers automated parallel mass-unquarantine for accounts caught during the raid.
• **Join-Velocity Auto-Shield (!raidmode auto on):**
  1. Monitors member join timestamps across a sliding window.
  2. If joins breach threshold (default: 8 joins / 5 seconds), auto-engages Raid Mode lockdown and Phone Verification.
  3. Dispatches high-priority alert container to #security-logs and DMs the Server Owner.
• **Threshold & Window Directives:**
  • \`!raidmode auto threshold <num>\`: Sets how many accounts trigger the auto-shield.
  • \`!raidmode auto window <sec>\`: Sets the join time window in seconds.`,
    example: '!raidmode on'
  },

  health: {
    name: 'health',
    aliases: ['audit', 'securityhealth', 'antinukeaudit', 'healthcheck'],
    category: 'Security & Antinuke Defense',
    clearance: 'Extra Owner',
    syntax: '!health / !audit',
    purpose: 'Runs real-time hierarchy, permission, persistence, AutoMod, logging, and Dashboard-synced Honeypot diagnostics rendered in sleek full grey subtext (# -#) formatting.',
    architecture:
`• **Full Grey Font (# / -#) CV2 Audit Console:**
  - Compact Components V2 status card rendering composite health integrity bar (0-100%) and telemetry across hierarchy, core permissions, AutoMod, logging, and tripwires.
• **Dashboard-Synced Honeypot & Tripwires:** Pulls the exact live Honeypot Canary Sentinel snapshot (trap channel, decoy role, configured punishment action, and HONEYPOT_TRIGGER incident counter) shared with the Web Dashboard, !automod, !security, and !honeypot.
• **Hierarchy & Permissions Validation:** Compares Athena's highest role against all roles above it with dangerous permissions and verifies all 8 critical operational permissions.
• **Defense Matrix, Persistence & Audit Socket Latency:** Checks Master Anti-Nuke, Extra Owner/Whitelist counts, Sentinel roles, AutoMod armor, Server/Security logs, and direct Undici TLS latency.`,
    example: '!health'
  },

  servermanager: {
    name: 'servermanager',
    aliases: ['servermgr', 'guildmanager', 'editserver', 'serversettings', 'serverprofile', 'sprofile', 'smgr', 'manageserver'],
    category: 'Server Management & Configuration',
    clearance: 'Extra Owner / Server Owner',
    syntax: '!servermanager [name|desc|avatar|banner|splash|discovery|boostbar|invites|verify|private|games|traits|tag|color|vanity] | /servermanager',
    purpose: 'Unified 4-tab Components V2 server control panel for editing server identity, media, Server Profile features (Games, Private Server toggle, Traits/Vibe badges, Tag, Brand Color), safety settings, and system/AFK channels.',
    architecture:
`• **4-Tab CV2 Hub:** Identity & Media, Profile (Games/Private Server/Traits), Safety & Features, and System Channels with Anti-Nuke self-edit suppression so Athena never falsely reverts its own edits.
• **Discord Server Profile Integration:** Syncs Private Server visibility toggle, detectable Games list (with live catalog search), up to 5 Traits/Vibe badges, Server Tag, and Brand Color via REST while honestly reporting any Discord API/Boost/Community restrictions.
• **Media & Prefix Shortcuts:** Accepts uploaded attachments, direct image URLs, or Pinterest links for icon, banner, invite splash, and discovery splash.`,
    example: '!servermanager'
  },

  qrmanager: {
    name: 'qrmanager',
    aliases: ['quarantinemanager', 'qrsetup', 'containment'],
    category: 'Security & Antinuke Defense',
    clearance: 'Extra Owner',
    syntax: '!qrmanager setup / !qrmanager status / !qrmanager setrole <@role> / !qrmanager setchannel <#channel> / !qrmanager setvc <#vc>',
    purpose: 'Automated quarantine containment setup, role binding, voice chamber isolation, and real-time status matrix with sleek Components V2 controls.',
    architecture:
`• **Interactive Quarantine Containment Status:**
  - Modern Components V2 status panel displaying containment readiness ratio (0-4 components).
  - Telemetry metrics tracking role status, category status, and system armed readiness.
• **One-Click Automated Setup (!qrmanager setup):**
  - Creates hidden isolation category, dedicated quarantine role, and restricted chat holding cell.
  - Automatically denies ViewChannel across all server channels for the quarantine role and grants access exclusively to the containment zone.
• **Dedicated Voice Chamber Isolation (!qrmanager setvc <#vc>):**
  - Configures dedicated voice chamber where suspicious accounts or raided joiners are isolated.
• **100% Database-Driven IDs:**
  - Persists and reads role, channel, and category IDs strictly from database configuration.`,
    example: '!qrmanager status'
  },

  tts: {
    name: 'tts',
    aliases: ['voice', 'voices', 'speak', 'say', 'ttsvoice', 'ttsvoices', 'contro', 'contromode', 'ttscontro', 'raptts', 'ttsmode'],
    category: 'Utilities & Voice Intelligence',
    clearance: 'Public / Everyone · Bot/Server Owner (clone / setvoiceid)',
    syntax: '!tts <msg> / !contro <msg> / !tts contro <msg> / !tts voices / !tts voice <name> / !tts mode <contro|normal> / !tts stop / !tts autovc',
    purpose: 'Zero-shot neural voice cloning & celebrity Text-to-Speech synthesis broadcasting directly into voice channels with Gradio Chatterbox/Qwen3-TTS zero-shot cloning, Gemini 2.5 Flash TTS, ElevenLabs Multilingual fallback, Contro rap delivery mode, and custom DSP mastering.',
    architecture:
`• **Celebrity & Creator Voice Roster (21 Voices):**
  - Includes **Naruto Aseem** powered by a 5-tier human voice cascade: (1) explicit ElevenLabs Clone ID, (2) direct **Zero-Shot Voice Cloning** via \`ResembleAI/Chatterbox\`, \`ResembleAI/chatterbox-turbo-demo\`, and \`Qwen/Qwen3-TTS\` using the real reference clip, (3) **Gemini 2.5 Flash Generative TTS** (\`Puck\`), (4) **ElevenLabs \`eleven_multilingual_v2\`** human fallback (preventing robotic Edge drops when free-tier quotas limit), and (5) Edge Neural fallback.
  - Also includes **Donald Trump**, **Narendra Modi**, **Barack Obama**, **Michael Jackson**, **Taylor Swift**, **Ariana Grande**, **Sabrina Carpenter**, **Justin Bieber**, **Elon Musk**, **Darth Vader**, **Chipmunk**, **Demon**, **Robot**, **Ghost**, and more.
• **Contro Mode (Fast Rap Flow):**
  - Rapidly delivers prompts in tight rhythmic rap cadence (~1.22x-1.38x paced cadence with punchy clean compression & limiter).
  - Trigger via \`!tts mode contro\`, \`!tts contro <prompt>\`, \`!tts naruto aseem contro <prompt>\`, \`/tts mode:contro\`, or the dashboard **Contro Mode (Rap)** toggle button.
• **Custom Voice Cloning & Binding:**
  - Owner commands \`!tts clone [voice]\` (uploads sample audio via ElevenLabs \`/v1/voices/add\`) and \`!tts setvoiceid naruto aseem <Voice_ID>\` bind exact ElevenLabs clones directly in SQLite & MongoDB.
• **Audio DSP Pipeline & VC Auto-TTS:**
  - Localized FFmpeg filter processing (\`asetrate\`, \`atempo\`, 3-band EQ, vibrato/flanger/compressor) + \`!tts voices\`, \`!tts voice naruto aseem\`, \`!tts stop\`, \`!tts autovc\`.`,
    example: '!tts naruto aseem contro Rapid fire beat drop across the voice channel!'
  },

  records: {
    name: 'records',
    aliases: ['security records', 'incidents', 'threats', 'live', 'liverecords', 'logs'],
    category: 'Security & Antinuke Defense',
    clearance: 'Extra Owner',
    syntax: '!security records / !security live / !antinuke records / /security action:records',
    purpose: 'Real-time security live audit & incident telemetry stream displaying neutralized attacks, execution speeds, and automatic rollbacks.',
    architecture:
`• **Live Memory Threat Stream:**
  • Sub-1ms real-time buffer of all neutralized attacks stored in SQLite database.
  • Retains up to 100 recent security events across all vectors: channel deletes, role creates, admin escalations, rogue bot additions, mass kicks/bans, and invite floods.
• **Forensic Breakdown Per Incident:**
  • Event Type: Exact vector neutralized (e.g. Channel Delete, Role Tampering, Rogue Invite).
  • Perpetrator Identification: Username, tag, and snowflake ID of the hostile account.
  • Countermeasure Verdict: Action executed (e.g. BAN_APPLIED, ROLES_STRIPPED, QUARANTINED) with execution speed (1-3ms execution).
  • Damage Repair & Rollback: State of restored channels, categories, or revoked permissions.
• **Tactile Control Interface:**
  • Interactive pagination controls (Prev / Next) to review threat history.
  • Refresh: Instantly syncs with the live SQLite audit ledger.
  • Firewall Status: One-click shortcut back to the 32-module defense matrix.
  • Clear History: Authorizes Server Owners to purge memory logs once reviewed.`,
    example: '!security records'
  },

  athena: {
    name: 'athena',
    aliases: ['guide', 'howto', 'askathena', 'assistant', 'athenahelp'],
    category: 'AI & System Intelligence',
    clearance: 'Public / Everyone',
    syntax: '!athena [question] / /athena [query]',
    purpose: 'Interactive Athena AI Specialist to explain all 390+ commands (1,440+ triggers), check availability, and provide 1-click grey action buttons.',
    architecture:
`• **Live Codebase RAG:** Dynamically indexes 390+ commands, 1,440+ triggers, exact global /slash availability, permission checks, and domain dossiers.
• **Fuzzy Typo Auto-Correction:** Employs Damerau-Levenshtein distance to automatically identify and correct misspelled commands (e.g. \`rnkthme\`, \`tcikets\`).
• **Context-Aware Thread Memory:** Preserves multi-turn conversational context for 10 minutes with rolling sliding expiry.
• **Clearance-Aware Guidance:** Adapts instructions to caller's authorization tier (Server Owner, Admin, Mod, Public).
• **One-Click Grey Action Buttons:** Generates neutral grey interactive buttons (\`style: 2\`) and synthesizes custom buttons on demand.
• **Flagship Gemini 3.8 Flash Pipeline:** High-reasoning AI backend with live elapsed progress telemetry and edge failover.`,
    example: '!athena how do I setup tickets with AI triage?'
  },

  ask: {
    name: 'ask',
    aliases: ['ai', 'neural', 'gemini'],
    category: 'Utilities & Integrations',
    clearance: 'Public / Everyone',
    syntax: '!ask <prompt> / /ask <prompt> [attachment]',
    purpose: 'Query Athena Prime Neural AI Engine for general, server-aware, vision, PDF document, and August-AI-style medical/health assistance.',
    architecture:
`• **Multi-Provider Multimodal Cascade:** Supports OpenAI Vision, Gemini Vision & native PDF analysis, Groq, and edge fallback.
• **Automatic Medical Companion Detection:** Health, symptom, lab-report, and medication questions automatically engage clinical triage, red-flag safety checks, and plain-language reference explanations.
• **Accent Borderless CV2 Container:** Dynamically formats answer using guild accent color, divider components, and sanitized markdown.`,
    example: '!ask explain my CBC hemoglobin 10.2 and MCV 72'
  },

  medical: {
    name: 'medical',
    aliases: ['med', 'healthai', 'doctor', 'august', 'symptom', 'symptoms', 'labreport', 'checkup', 'rxcheck', 'medcheck', 'rx'],
    category: 'AI & Medical Health Companion',
    clearance: 'Public / Everyone (Also works privately in DMs)',
    syntax: '!medical [query|lab|rx|emergency] / /medical [consult|lab|rx|emergency]',
    purpose: 'August-AI (WhatsApp) inspired personal medical companion for symptom triage, blood/lab report PDF & photo decoding, prescription & interaction checks, wellness guidance, and emergency red-flag escalation.',
    architecture:
`• **Clinical Triage & Emergency Red-Flag Engine (medicalEngine.js):** Screens cardiac, stroke (FAST), airway/anaphylaxis, bleeding, and crisis patterns immediately before educational analysis.
• **Lab & Prescription Multimodal Decoder:** Parses attached images, PDFs, or pasted lab tables/Rx text across English, Tamil, and Tanglish with reference ranges and interaction cautions.
• **WhatsApp-Like Private DM Consults:** Running !med / !medical / !august directly inside Athena DMs keeps personal health questions out of public server channels without triggering ModMail.`,
    example: '!med lab Hemoglobin 10.2 g/dL, TSH 6.8 mIU/L'
  },

  aimode: {
    name: 'aimode',
    aliases: ['aimode'],
    category: 'Utilities & Integrations',
    clearance: 'Extra Owner',
    syntax: '!aimode [status|on|off|channel #channel]',
    purpose: 'Configure conversational AI assistant mode and bind dedicated chat channels.',
    architecture:
`• **Channel ID Binding:** Binds dedicated channel ID to SQLite guild configuration.
• **Strict Isolation:** In all standard channels, AI replies are strictly restricted to the !ask command to prevent unwanted chatter.`,
    example: '!aimode channel #ai-chat'
  },

  aiannounce: {
    name: 'aiannounce',
    aliases: ['aian', 'ai-announce', 'smartannounce', 'studioannounce'],
    category: 'Server Administration & AI Tools',
    clearance: 'Extra Owner',
    syntax: '!aiannounce [prompt] [#channel] / /aiannounce [prompt] [channel]',
    purpose: 'Launch the AI Announcement Studio to transform rough ideas, typos, or notes into stunning Discord announcements with live preview, custom emojis, and target channel selection.',
    architecture:
`• **Human-Speech Error Resilience:** Ingests brief, informal notes or typo-filled user text, enhancing structure and tone via Gemini 3.8 Flash High.
• **Custom Emoji & Raw ID Resolution:** Scans for full emojis (<:name:id>, <a:name:id>) or raw 18-19 digit Discord IDs specified for titles or bullets.
• **Interactive Studio Preview:** Renders an ephemeral Components V2 container with channel select dropdown, broadcast mention mode (@everyone, @here, Silent), and modal editing.
• **Display Limit Budgeting:** Enforces strict payload text budgeting (<= 3,800 characters) via sanitizeCV2Payload to prevent Discord 50035 errors.`,
    example: '!aiannounce Movie night at 8pm IST, snacks provided, use emoji id 1557841381630681106 for bullets #announcements'
  },

  db: {
    name: 'db',
    aliases: ['botdb', 'dbbackup', 'dbrestore', 'dbexport', 'database'],
    category: 'Utilities & Integrations',
    clearance: 'Bot Owner',
    syntax: '!db [status|backup|restore|export|setchannel #channel]',
    purpose: 'Manage automated Discord database cloud backups, SQLite WAL checkpoints, and zero-downtime host recovery.',
    architecture:
`• **Dual-Payload Serialization:** Flushes memory cache to JSON and triggers wal_checkpoint(TRUNCATE) on SQLite database.
• **Cloud Discord Storage:** Uploads timestamped snapshots (db.json + stats.db) with structured diagnostic metrics cards.
• **Zero-Downtime Auto-Restore:** Detects fresh host migrations upon boot and automatically pulls and restores database state from Discord without manual copying.`,
    example: '!db backup'
  },

  balance: {
    name: 'balance',
    aliases: ['bal', 'coins', 'money'],
    category: 'Community & Engagement',
    clearance: 'Public / Everyone',
    syntax: '!balance / !bal [@user] / /balance [user]',
    purpose: 'Displays wallet balance, vault reserves, and daily streak progress in Athena Coins.',
    architecture:
`• **Ledger Resolution:** Queries SQLite economy tables with atomic fallback to default starting stipend.
• **CV2 Container:** Renders financial status inside a dark borderless Components V2 panel.`,
    example: '!bal @user'
  },

  daily: {
    name: 'daily',
    aliases: ['claimdaily'],
    category: 'Community & Engagement',
    clearance: 'Public / Everyone',
    syntax: '!daily / /daily',
    purpose: 'Claim 24-hour coin dividend with consecutive day streak multipliers, Streak Shield rescues, and Dividend Elixirs.',
    architecture:
`• **Streak Clock & Shield Rescue:** Enforces 24-hour cooldown. If inactive for >48h, automatically consumes an owned Streak Shield to rescue your streak.
• **Multiplier & Elixir Calculation:** Awards +300 base coins plus up to +600 streak bonus coins. Automatically doubles payout if Dividend Elixir buff is active.`,
    example: '!daily'
  },

  shop: {
    name: 'shop',
    aliases: ['market', 'store'],
    category: 'Community & Engagement',
    clearance: 'Public (View/Buy) / Extra Owner (Add/Remove Roles)',
    syntax: '!shop [crates|boosters|gear|gems|collectibles|pets|roles] | !shop buy <item_id> [quantity] | !shop sell <item_id> [quantity]',
    purpose: 'Browse and purchase across 7 commerce departments: mystery crates, luck boosters, hunting/fishing gear, rare gems, luxury flex pieces, companion eggs, and server roles.',
    architecture:
`• **7-Department Catalog:** Interactive Components V2 catalog spanning Mystery Crates, Boosters & Charms, Adventure Gear, Gems & Ores, Prestige Collectibles, Mythical Eggs, and Server Roles.
• **Atomic Multi-Quantity Purchasing & Selling:** Validates wallet balance and atomically adds items to user backpack (!inv) or liquidates mined ores and aquatic catches for cash.`,
    example: '!shop buy crate_common 3'
  },

  inventory: {
    name: 'inventory',
    aliases: ['inv', 'bag'],
    category: 'Community & Engagement',
    clearance: 'Public / Everyone',
    syntax: '!inventory [@user] / !inv',
    purpose: 'Inspect owned mystery crates, active luck boosters, countdown timers, and prestige collectibles.',
    architecture:
`• **Backpack Matrix:** Displays real-time counts for owned crates, consumable boosters, streak shields, and rings.
• **Active Buff Timers:** Live relative Discord timestamps showing countdowns for active Lucky Clovers, Gambler's Charms, and Dividend Elixirs.`,
    example: '!inv'
  },

  open: {
    name: 'open',
    aliases: ['unbox', 'crate'],
    category: 'Community & Engagement',
    clearance: 'Public / Everyone',
    syntax: '!open <crate_id>',
    purpose: 'Unbox a mystery crate from your inventory to reveal surprise coin jackpots, luck charms, and rare loot.',
    architecture:
`• **Loot Probability Engine:** Rolls tiered coin payouts with bonus chances for Lucky Clovers, Streak Shields, and Gambler's Charms.
• **Booster Synergy:** Automatically applies +25% bonus coin payouts if Gambler's Charm is active.`,
    example: '!open crate_common'
  },

  use: {
    name: 'use',
    aliases: ['consume', 'activate'],
    category: 'Community & Engagement',
    clearance: 'Public / Everyone',
    syntax: '!use <item_id>',
    purpose: 'Activate consumable boosters and charms from your backpack to gain timed gaming buffs.',
    architecture:
`• **Buff Engine:** Activates Lucky Clovers (+12% win rate on coinflip/slots/blackjack), Gambler's Charms (+25% casino payouts), or Dividend Elixirs (2x daily).
• **Intelligent Routing:** Automatically opens crates if a crate ID is passed, or explains passive protection for Streak Shields.`,
    example: '!use lucky_clover'
  },

  slots: {
    name: 'slots',
    aliases: ['slot'],
    category: 'Community & Engagement',
    clearance: 'Public / Everyone',
    syntax: '!slots <bet>',
    purpose: 'Classic 3-reel casino slot machine with payout multipliers, pair victories, and jackpot crowns.',
    architecture:
`• **Reel Mechanics:** Spins 3 independent reels across 5 distinct symbols (👑 20x Jackpot, 💎 12x, 🔔 7x, 🍇 5x, 🍒 3x, and 1.5x pair match).
• **Booster Multipliers:** Integrates with active Lucky Clovers (enhanced match odds) and Gambler's Charms (+25% bonus payout).`,
    example: '!slots 100'
  },

  coinflip: {
    name: 'coinflip',
    aliases: ['cf', 'flip'],
    category: 'Community & Engagement',
    clearance: 'Public / Everyone',
    syntax: '!coinflip <heads|tails> <amount>',
    purpose: 'Wager coins in a provably fair 50/50 double-or-nothing coin toss with Lucky Clover, Golden Horseshoe, and Phoenix Feather synergy.',
    architecture:
`• **Atomic Ledger Verification:** Deducts bet before coin execution and credits payouts immediately on victory.
• **Gear & Buff Synergy:** Boosts win probability with Lucky Clovers (+12%) and Golden Horseshoe (+20%), plus Phoenix Feather loss salvage.`,
    example: '!coinflip heads 100'
  },

  sell: {
    name: 'sell',
    aliases: ['market-sell'],
    category: 'Community & Engagement',
    clearance: 'Public / Everyone',
    syntax: '!sell <item_id> [quantity]',
    purpose: 'Liquidate mined ores, caught fish, gems, or spare gear from your backpack for instant Athena coins.',
    architecture:
`• **Instant Liquidation:** Converts backpack items to coins at established unit resale values.
• **Atomic Deductions:** Atomically checks owned item counts and credits user wallet with instant audit confirmation.`,
    example: '!sell gem_ruby 1'
  },

  hunt: {
    name: 'hunt',
    aliases: ['h'],
    category: 'Community & Engagement',
    clearance: 'Public / Everyone',
    syntax: '!hunt / !h',
    purpose: 'Embark on a woodland hunt to track and capture wildlife for coin bounties.',
    architecture:
`• **Gear Scaling:** Integrates with Hunter\'s Longbow (+30% coins), Dragon Crossbow (+75% coins & Mythical Tier), and Golden Net (2x Mythic rate).
• **Cooldown & Synergies:** 15s cooldown, instantly resettable with Hourglass of Chronos, plus +35 coins from Coin Magnet.`,
    example: '!hunt'
  },

  fish: {
    name: 'fish',
    aliases: ['f'],
    category: 'Community & Engagement',
    clearance: 'Public / Everyone',
    syntax: '!fish / !f',
    purpose: 'Cast your line into deep ocean waters for aquatic bounties and sunken treasure chests.',
    architecture:
`• **Deep-Sea Equipment:** Synergizes with Sturdy Fishing Rod, Titan Harpoon (+75%), Golden Net, and Enchanted Bait.
• **Sunken Treasure Drops:** Chance to salvage rare cut rubies and sapphires from sunken pirate galleons.`,
    example: '!fish'
  },

  mine: {
    name: 'mine',
    aliases: ['dig', 'm'],
    category: 'Community & Engagement',
    clearance: 'Public / Everyone',
    syntax: '!mine / !dig / !m',
    purpose: 'Excavate subterranean shafts to extract coal, iron ingots, gold bullion, and rare gemstones.',
    architecture:
`• **Mining Excavation:** Benefits from Sturdy Iron Pickaxe, Diamond Core Drill (3x gem frequency), and Mining Dynamite (3x blast chunks).
• **Economy Integration:** Mined ores and gems are saved to backpack and can be sold with \`!sell <id>\` for huge coin payouts.`,
    example: '!mine'
  },

  blackjack: {
    name: 'blackjack',
    aliases: ['bj', '21'],
    category: 'Community & Engagement',
    clearance: 'Public / Everyone',
    syntax: '!blackjack <bet> / /blackjack bet: <amount>',
    purpose: 'Interactive casino card table with Components V2 buttons and 3:2 Natural 21 payouts.',
    architecture:
`• **Deck & Dealer Logic:** 52-card deck with Fisher-Yates shuffling, Ace valuation (1/11), and dealer stand on 17.
• **Components V2 Controls:** Live \`Hit\`, \`Stand\`, and \`Double Down\` button collectors with atomic wallet deduction and cloud backup sync.`,
    example: '!blackjack 250'
  },

  roulette: {
    name: 'roulette',
    aliases: ['roul', 'wheel'],
    category: 'Community & Engagement',
    clearance: 'Public / Everyone',
    syntax: '!roulette <bet> <red|black|green|even|odd|0-36>',
    purpose: 'European roulette wheel betting with proportional payout odds.',
    architecture:
`• **Wheel Mechanics:** Numbers 0-36 (0 is Green 14x, Red/Black 2x, Even/Odd 2x, Straight number 36x).
• **Ledger Sync:** Deducts bet upfront and reconciles winnings immediately upon spin completion.`,
    example: '!roulette 500 red'
  },

  trivia: {
    name: 'trivia',
    aliases: ['quiz', 'tournament'],
    category: 'Community & Engagement',
    clearance: 'Public / Everyone',
    syntax: '!trivia [wager] / /trivia [wager]',
    purpose: 'Interactive 4-choice knowledge tournament with coin rewards and bounty payouts.',
    architecture:
`• **Randomized Options:** Shuffles question choices across 4 Components V2 buttons with 25-second countdown collectors.
• **Bounty Mode:** Awards 50 coins on free trivia, or doubles wagered coin balance upon correct answer.`,
    example: '!trivia 100'
  },

  gamestats: {
    name: 'gamestats',
    aliases: ['mgstats', 'casinostats'],
    category: 'Community & Engagement',
    clearance: 'Public / Everyone',
    syntax: '!gamestats [@user] / /gamestats [user]',
    purpose: 'View your personal or another user\'s casino records, wins, and net earnings.',
    architecture:
`• **Telemetry Matrix:** Pulls blackjack, roulette, and trivia wins, total wagered, total won, and net profit from \`db.cache.minigamesStats\`.`,
    example: '!gamestats @User'
  },

  lockdown: {
    name: 'lockdown',
    aliases: ['ld', 'paniclockdown'],
    category: 'Security & Access Control',
    clearance: 'Extra Owner',
    syntax: '!lockdown <1|2|3|off> / /lockdown tier: <tier>',
    purpose: 'One-click emergency server panic lockdown with tiered intensity and pre-lockdown bitmask snapshots.',
    architecture:
`• **Tier 1 (Soft):** Mutes text \`SendMessages\` and voice \`Speak\` across public channels for \`@everyone\`.
• **Tier 2 (Medium):** Tier 1 + Denies reactions, commands, attachments, embeds, and auto-engages Raid Mode.
• **Tier 3 (Nuclear):** Total blackout. Denies \`ViewChannel\` across all channels (rules/quarantine visible but muted).
• **Pre-Lockdown Snapshot:** Persists all pre-lockdown channel overwrites to database disk before applying changes.`,
    example: '!lockdown 2'
  },

  unlockdown: {
    name: 'unlockdown',
    aliases: ['unld', 'unlockserver', 'liftlockdown'],
    category: 'Security & Access Control',
    clearance: 'Extra Owner',
    syntax: '!unlockdown / /unlockdown',
    purpose: 'Lifts panic lockdown and recovers exact pre-lockdown channels and role bitmasks from database snapshot.',
    architecture:
`• **Snapshot Reconstruction:** Re-applies exact saved \`allow\` and \`deny\` bitfields to all channels and normalizes Raid Mode.`,
    example: '!unlockdown'
  },

  voiceanalytics: {
    name: 'voiceanalytics',
    aliases: ['va', 'vcstats', 'voiceheatmap'],
    category: 'Voice Utilities',
    clearance: 'Extra Owner',
    syntax: '!voiceanalytics / /voiceanalytics',
    purpose: '24-hour diurnal voice activity heatmaps, peak engagement windows, and channel telemetry.',
    architecture:
`• **Live Session Tracking:** Monitored via \`voiceStateUpdate.js\` sessions with minute-accurate diurnal bucket aggregation in SQLite/DB.`,
    example: '!voiceanalytics'
  },

  csay: {
    name: 'csay',
    aliases: ['sayc', 'saycv2', 'cv2say', 'containersay'],
    category: 'Server Administration',
    clearance: 'Manage Messages',
    syntax: '!csay [#channel | id] <message> / /csay message:<text> [channel] [image]',
    purpose: 'Sends your exact message (multi-line markdown + optional image) inside a clean borderless Components V2 container.',
    architecture:
`• **Pure Borderless Container:** Wraps your exact text in a \`type: 17\` CV2 container with no forced heading, divider, or footer. Supports \`\\n\` line breaks, real newlines, and auto-chunking past 3,900 chars.
• **Safe Attachment Re-Upload:** Re-uploads attached images as buffers so deleting the command trigger message never breaks the rendered image.
• **Remote Channel Guard:** Cross-server \`channel_id\` dispatch is restricted to the Bot Owner.`,
    example: '!csay #announcements Server maintenance starts in 10 minutes!'
  },

  announce: {
    name: 'announce',
    aliases: ['announc', 'announcement'],
    category: 'Server Administration',
    clearance: 'Manage Messages / Extra Owner+',
    syntax: '!announce [edit <messageLink | messageId | #channel messageId>] / /announce [edit]',
    purpose: 'Interactive Components V2 announcement builder with persistent published history and anytime live editing.',
    architecture:
`• **Persistent Published Registry:** Saves the latest 50 published announcements per guild in \`db.cache.announcements\`, keeping an active **Edit Published** button + **Jump to Message** link on post-publish cards across restarts.
• **3 Live Edit Entrypoints:** Click **Edit Published** on the original card, select from the recent-announcements dropdown inside \`!announce\`, or run \`!announce edit <messageLink | messageId | #channel messageId>\` (also parses older bot-authored CV2 announcements published before tracking).
• **Permission Guard:** Requires \`Manage Messages\`, \`Administrator\`, or Extra Owner+ on all \`ann_\` buttons, modals, and select menus.
• **Media Pipeline:** Supports direct URLs, Pinterest links (\`pin.it\` / \`pinterest.com\`), and clearing via blank/\`none\`.`,
    example: '!announce edit https://discord.com/channels/123456789012345678/234567890123456789/345678901234567890'
  },

  studio: {
    name: 'studio',
    aliases: ['embedstudio', 'containerstudio'],
    category: 'Server Administration',
    clearance: 'Extra Owner',
    syntax: '!studio [create|list|send|delete] / /studio action: <action>',
    purpose: 'Interactive container, embed & announcement builder studio with persistent template storage.',
    architecture:
`• **Modal Builder & Preview:** Composes Discord Components V2 borderless containers with ephemeral live preview and disk persistence.`,
    example: '!studio list'
  },

  auditlogs: {
    name: 'auditlogs',
    aliases: ['audit', 'forensics'],
    category: 'Server Administration',
    clearance: 'View Audit Log',
    syntax: '!auditlogs [@user] [limit] / /auditlogs [user] [limit]',
    purpose: 'Forensic audit log search with member filtering, action classifier, and relative timestamps.',
    architecture:
`• **Gateway Interrogation:** Fetches \`GuildAuditLogs\` filtered by moderator or target, mapping action types to clear telemetry events.`,
    example: '!auditlogs @RogueMod 10'
  },

  ranktheme: {
    name: 'ranktheme',
    aliases: ['setranktheme', 'cardtheme'],
    category: 'Community & Engagement',
    clearance: 'Public / Everyone',
    syntax: '!ranktheme <hogwarts|athena> / /ranktheme [theme]',
    purpose: 'Switch personalized XP rank card visual theme between Hogwarts Looping Animated GIF and Athena Classic (Obsidian & God of War stone card).',
    architecture:
`• **Available Themes:**
  1. \`!ranktheme athena\` (or \`classic\`) \u2014 The sleek Obsidian & God of War stone card.
  2. \`!ranktheme hogwarts\` \u2014 Cinematic Looping Animated GIF with soaring Hedwig owl & flaming altar.
• **Theme Persistence:** Stores user aesthetic choice in SQLite database (\`userRankThemes\`).
• **Canvas/FFmpeg Pipeline:** Hogwarts theme renders 12-frame 10 FPS palettegen GIF; Athena theme renders ultra-HD stone card with Cinzel God of War typography.`,
    example: '!ranktheme athena'
  },

  rankrewards: {
    name: 'rankrewards',
    aliases: ['levelrewards', 'lvlaur', 'xprewards'],
    category: 'Community & Engagement',
    clearance: 'Public / Extra Owner',
    syntax: '!rankrewards [list|add <level> <@role>|remove <level>]',
    purpose: 'Configure automatic role rewards granted upon reaching specific XP levels.',
    architecture:
`• **Level Ascension Hook:** Processed during processLevelUp in xpEngine.js.
• **Role ID Verification:** Fetches and assigns roles strictly by Discord Role ID with bot hierarchy validation.`,
    example: '!rankrewards add 10 @Veteran'
  },

  unbypassable: {
    name: 'unbypassable',
    aliases: ['unb', 'sentinels', 'persistenceroles'],
    category: 'Security & Access Control',
    clearance: 'Public Telemetry / Extra Owner Deployment',
    syntax: '!unbypassable [deploy|check|status|repair]',
    purpose: 'Inspects and auto-deploys Athena Unbypassable and Athena Firewall persistence sentinel roles.',
    architecture: 
`• **Persistence Sentinel Roles:** Queries guild role hierarchy, verifies position of bot's integration role, and provisions \`Athena Unbypassable\` and \`Athena Firewall\` persistence sentinel roles.
• **Anti-Strip Protection:** Continuously monitors role stripping attempts and auto-re-adds both sentinel roles if removed.
• **Anti-Role Delete Guard:** Auto-recreates roles with exact Administrator privileges if deleted by a rogue admin.
• **Anti-Role Perm Modification:** Auto-restores Administrator privileges if permissions are tampered with.
• **Bot Role Assignment:** Ensures both sentinel roles remain bound to Athena at the highest hierarchy position.`,
    example: '!unbypassable'
  },

  neutralizeonboarding: {
    name: 'neutralizeonboarding',
    aliases: ['onboarding', 'neutralize'],
    category: 'Security & Access Control',
    clearance: 'Extra Owner / Server Owner',
    syntax: '!neutralizeonboarding [audit|clean]',
    purpose: 'Scans Discord Community Onboarding questionnaire prompts for dangerous permissions and neutralizes unlogged role exploits.',
    architecture: 
`• **REST Inspection:** Connects to \`/guilds/{id}/onboarding\` endpoint and inspects all prompt options.
• **Permission Bitfield Scan:** Flags any option attached to roles with \`Administrator\`, \`Manage Server\`, \`Manage Roles\`, etc.
• **Proactive Scrubbing:** Removes the role reference from the onboarding prompt, sets role permissions to 0n, and quarantines unauthorized holders.
• **Exploit Protection:** Closes the zero-audit-log Linked Role & Onboarding privilege escalation loophole.`,
    example: '!neutralizeonboarding'
  },

  antinuke: {
    name: 'antinuke',
    aliases: ['an'],
    category: 'Security & Access Control',
    clearance: 'Extra Owner / Server Owner',
    syntax: '!antinuke [config|status|guide]',
    purpose: 'Interactive dashboard for Athena Prime zero-day autonomous antinuke defense system.',
    architecture: 
`• **Strike Engine:** Direct REST API execution strikes nukers in ~1-3 milliseconds upon threshold breach.
• **Websocket Wiretap:** Intercepts role, channel, webhook, and member events with zero gateway latency.
• **Condemned Cache:** Known malicious actors are immediately isolated without redundant audit evaluations.
• **Channel & Role Healing:** Automatically reconstructs deleted channels and roles with original permissions intact.`,
    example: '!antinuke config'
  },

  honeypot: {
    name: 'honeypot',
    aliases: ['trap', 'ghosttrap', 'canary', 'hp', 'raidertrap'],
    category: 'Security & Antinuke Defense',
    clearance: 'Extra Owner (or Server Owner)',
    syntax: '!honeypot [setup [ban|timeout|kick] | punish <ban|timeout|kick> | remove | status] / /honeypot',
    purpose: 'Ghost Honeypot Sentinel configuring invisible tripwire canary channels and roles with configurable counter-measures (ban, timeout, kick).',
    architecture:
`• **Zero-Tolerance Decoy Trap:**
  - Creates isolated \`#canary-trap-sentinel\` hidden from normal members (@everyone Deny ViewChannel) but visible to selfbots and token scrapers enumerating channels.
  - Canary role strictly bound by Discord Snowflake ID in database.
• **Configurable Counter-Measure Strikes:**
  - Setup with Choice: \`!honeypot setup [ban|timeout|kick]\` (e.g. \`!honeypot setup timeout\`).
  - Slash: \`/honeypot setup [punishment: Direct Ban | 28-Day Maximum Timeout | Server Kick]\`.
  - Subcommand: \`!honeypot punish <ban|timeout|kick>\` or \`/honeypot punishment <action>\`.
  - 1-Click Dashboard Toggle: Cycle punishments directly with the \`[Punishment: BAN / TIMEOUT / KICK]\` button.
• **Sub-10ms Direct Execution:**
  - Single REST API action with zero lag and zero redundant role stripping before enforcement.
  - Ban: Instant permanent ban (\`Routes.guildBan\`) with 7-day message wipe.
  - Timeout: Instant 28-day maximum timeout via direct \`Routes.guildMember\` PATCH.
  - Kick: Instant direct removal via \`Routes.guildMember\` DELETE.
• **Forensic Telemetry:**
  - Intercepted messages automatically log intruder ID, payload snippet, and latency to the security channel.`,
    example: '!honeypot setup timeout'
  },

  sectrack: {
    name: 'sectrack',
    aliases: ['securitytrack', 'tracksec', 'antinuketrack', 'threattrack', 'shieldtrack', 'trackshield', 'secwatch', 'secradar', 'threatradar', 'secmonitor', 'guardtrack', 'trackops'],
    category: 'Security & Telemetry',
    clearance: 'Server Owner / Extra Owner',
    syntax: '!sectrack [overview|transport|wiretap|auth|recovery|shields] / /sectrack [view]',
    purpose: 'Displays all real-time security, Raw TLS, Audit Ring, O(1) whitelist, BotAdd zero-immunity, recovery, and 32-shield trackers with built-in explanations.',
    architecture:
`• **6 Interactive Telemetry Views:** Overview, Transport (16 Raw TLS + 8 HTTP/2 + X-RateLimit buckets), Wiretap (Audit Ring, 1.2s cooldown, 2s burst, Single-Hit Killshot), Auth (O(1) Whitelist Index + Strict Owner BotAdd + Inviter Cascade), Recovery (RAM Snapshots, markPendingSelfCreate, Restoration Queue), and 34 Shields (All 34 modules + AntiStrip 3.5s + 2FA).
• **Zero Blind Spots:** Built-in architectural explanations sit directly below live server & socket metrics so admins can audit why and how every countermeasure operates.`,
    example: '!sectrack transport'
  },

  liveops: {
    name: 'liveops',
    aliases: ['livemonitor', 'telemetry', 'sysmon', 'matrixmon', 'perfmon', 'mon'],
    category: 'Utility & System Telemetry',
    clearance: 'Server Owner / Extra Owner',
    syntax: '!liveops [overview|speed|antinuke|voice|daemons] / /liveops [view]',
    purpose: 'Real-time live operational monitor with speeds, latencies, antinuke matrix, and daemon metrics.',
    architecture:
`• **Command Activation & Aliases:**
  - Prefix: \`!liveops\` (Aliases: \`!livemonitor\`, \`!telemetry\`, \`!sysmon\`, \`!matrixmon\`, \`!perfmon\`, \`!mon\`).
  - Slash: \`/liveops [view: overview | speed | antinuke | voice | daemons]\`.
  - Direct View Jump: \`!liveops speed\`, \`!liveops antinuke\`, \`!liveops voice\`, \`!liveops daemons\`.
• **Telemetry Subsystems:**
  - **Master Overview:** Realtime memory heap, RSS, external buffers, CPU user/system clock, Node.js event loop lag, SQLite WAL cache status, WebSocket heartbeat, and live REST HTTPS roundtrip ping.
  - **Speed & Latencies:** Sub-10ms execution benchmarks for raw ban, role strip, channel lock, timeout, DB read/write, and audit log polling.
  - **Antinuke & Heuristics:** Active tripwires, burst tracker, zero-trust enforcement velocity, and hostile elimination stats.
  - **Voice Telemetry:** Active voice connections, audio pipeline latency, soundboard buffers, and channel sweepers.
  - **Storage & Daemons:** Background worker telemetry (auto-deploy watcher, backup sync, thought broadcaster, stats channels).`,
    example: '!liveops speed'
  },

  changelog: {
    name: 'changelog',
    aliases: ['updates', 'changes', 'cl', 'release', 'notes'],
    category: 'Utility & Release History',
    clearance: 'Extra Owner',
    syntax: '!changelog [page] / /changelog [page]',
    purpose: 'View the latest Athena Prime updates, optimizations, and release history across the last 5 days.',
    architecture:
`• **Command Activation & Aliases:**
  - Prefix: \`!changelog [page]\` (Aliases: \`!updates\`, \`!changes\`, \`!cl\`, \`!release\`, \`!notes\`).
  - Slash: \`/changelog [page: 1 to 5]\`.
• **5-Day Rolling Release History:**
  - Page 1 (Today · 08 Nov 2026): Sub-10ms direct ban velocity, configurable honeypot punishments (ban, timeout, kick), and LiveOps telemetry matrix.
  - Page 2 (07 Nov 2026): Flagship entertainment suites (Meme Lab, CV2 Arcade, Family Tree, Voice Soundboard) & raw gateway wiretaps.
  - Page 3 (06 Nov 2026): Support ticket overhaul with transcript auto-exports & autonomous defense swarm.
  - Page 4 (05 Nov 2026): Components V2 borderless theme, symmetrical typography & animated beat navigation controls.
  - Page 5 (04 Nov 2026): Persistence sentinel roles (Athena Unbypassable/Firewall) & strict database Snowflake ID binding.
• **Components V2 Pagination Engine:**
  - Animated beat navigation buttons (Previous, Latest/Home, Next, Close) for seamless in-place container state transitions.`,
    example: '!changelog 1'
  },

  togif: {
    name: 'togif',
    aliases: ['mp4togif', 'convertgif', 'gifconvert', 'vidtogif', 'v2g'],
    category: 'Utility & Media Processing',
    clearance: 'Extra Owner',
    syntax: '!togif [file/url] / /togif [file] [url] [fps] [duration] [speed]',
    purpose: 'Convert any MP4, MOV, or WebM video file or URL into a high-quality animated looping GIF.',
    architecture:
`• **Command Activation & Aliases:**
  - Prefix: \`!togif [link]\` (or upload an MP4, or reply to a video with \`!togif\`).
  - Aliases: \`!mp4togif\`, \`!convertgif\`, \`!gifconvert\`, \`!vidtogif\`, \`!v2g\`.
  - Slash: \`/togif [file: attachment] [url: link] [fps: 8-25] [duration: 1-30] [speed]\`.
• **Encoding Pipeline & Technology:**
  - **ffmpeg-static Binary Integration:** Direct headless video frame decoding without requiring host system dependencies.
  - **Dual-Pass Palette Generation:** Generates a custom 256-color palette using Lanczos scaling for crystal-clear color fidelity and artifact elimination.
  - **Auto-Size Safeguard:** Automatically monitors output file sizes and engages secondary compression if a GIF exceeds 8MB, ensuring Discord upload acceptance.
  - **Universal Format Support:** Decodes MP4, MOV, WebM, MKV, AVI, and direct Pinterest video links.`,
    example: '!togif https://example.com/video.mp4'
  },

  firewall: {
    name: 'firewall',
    aliases: ['fw', 'matrix', 'telemetry', 'statusnet'],
    category: 'Security & Access Control',
    clearance: 'Public / Everyone',
    syntax: '!firewall',
    purpose: 'Inspects real-time Athena firewall telemetry stream, gateway connection, SQLite WAL, and global defense matrix.',
    architecture: 
`• **WebSocket TLS 443 Wiretap:** Directly hooks the Discord Gateway socket client to sample round-trip heartbeat ping in real-time (<20ms nominal).
• **REST Rate-Limit Bucket Synchronization:** Interrogates internal REST sequential request queues and confirms rate-limit tokens across global and route buckets.
• **SQLite Database & Memory Cache:** Telemetry on active server caches, WAL disk synchronization, and in-memory incident buffers.
• **Cloud Backup Sync:** Tracks real-time status and timestamps of cloud database snapshots.
• **Global Antinuke Defense Matrix:** Displays network-wide coverage and local module arming metrics.
• **Process Runtime & V8 Engine:** Monitors real-time heap and RSS memory consumption.`,
    example: '!firewall'
  },

  panic: {
    name: 'panic',
    aliases: ['emergency', 'lockdown'],
    category: 'Security & Access Control',
    clearance: 'Extra Owner / Server Owner',
    syntax: '!panic / !emergency',
    purpose: 'Immediately freezes the entire server, revokes public send permissions, and initiates full defensive lockdown.',
    architecture: 
`• **Channel Mass Overwrite:** Simultaneously updates \`@everyone\` permission overwrites across all channels to deny \`SendMessages\`, \`AddReactions\`, and \`Connect\`.
• **Invite Invalidation:** Pauses or disables guild invites to halt active raids in progress.
• **Lift Command:** \`!endemergency\` cleanly restores previous channel permissions from database cache.`,
    example: '!panic'
  },

  automod: {
    name: 'automod',
    aliases: ['filters', 'automoderator'],
    category: 'Security & Access Control',
    clearance: 'Extra Owner / Server Owner',
    syntax: '!automod [config|bypass|advanced]',
    purpose: 'Interactive configuration console for real-time link, invite, phishing, word filter defenses, and unified Honeypot Canary Sentinel controls.',
    architecture: 
`• **Multi-Tier Processing:** Synchronous message inspection across regular expression, unicode normalization, and domain whitelists.
• **Unified Honeypot Canary Controls:** !automod config and !automod advanced mirror the exact same Honeypot channel, decoy role (Athena Canary Sentinel), punishment (Ban/Timeout/Kick), and HONEYPOT_TRIGGER telemetry as the Web Dashboard, !health, and !honeypot.
• **Granular Role Bypass:** Allows specific trusted roles to bypass individual filter modules while enforcing rules on general members.`,
    example: '!automod config'
  },

  scanserver: {
    name: 'scanserver',
    aliases: ['auditperms', 'secscan'],
    category: 'Security & Access Control',
    clearance: 'Extra Owner / Server Owner',
    syntax: '!scanserver',
    purpose: 'Audits every role and integrated bot in the server for dangerous permissions, rogue integrations, and privilege escalation risks.',
    architecture: 
`• **Permission Matrix Audit:** Inspects all guild roles for \`Administrator\` (0x8) and administrative flags.
• **Bot Integration Audit:** Flags external bots holding dangerous permissions that are not registered in Athena's trusted whitelist (\`!botwhitelist\`).
• **Actionable Report:** Outputs a structured Components V2 container detailing vulnerable roles and recommendations.`,
    example: '!scanserver'
  },

  entry: {
    name: 'entry',
    aliases: ['gate', 'screening', 'gatekeeper', 'serverentry'],
    category: 'Security & Access Control',
    clearance: 'Bot Owner (Universal Remote via DMs) & Extra Owner (Local Server)',
    syntax: '!entry deploy [#channel] / !entry accept <userId> [guildId] / !entry deny <userId> [guildId] / !entry remote on|off',
    purpose: 'Complete Server Join Application & Gatekeeper screening suite with Bot Owner Remote DM acceptance across all servers.',
    architecture: 
`• **Screening Gate & Holding Role Quarantine:** Incoming members receive an unverified holding role denying server access until an application is approved.
• **Interactive Modal Questionnaire:** Applicants click a deployed button to complete a customizable questionnaire modal.
• **Dual-Tier Approval Architecture:**
  1. **Local Server Admins:** Receive application review cards in their configured staff log channel and can accept or deny locally.
  2. **Bot Owner Universal Remote Review:** Applications across ANY server running Athena are delivered directly to the Bot Owner's DMs with interactive Accept / Deny buttons and custom kick reason modals.
• **100% Database Snowflake ID Binding:** All channels, verified roles, holding roles, and pending applications are tracked strictly by Snowflake IDs in SQLite.`,
    example: '!entry deploy #welcome'
  },

  quarantine: {
    name: 'quarantine',
    aliases: ['qr', 'q', 'isolate', 'jail', 'freeze', 'quarantined', 'qzone', 'isolation', 'iso', 'lock', 'timeoutq', 'quar', 'quarant', 'quaran', 'quarantineuser', 'setquarantine', 'addquarantine'],
    category: 'Security & Access Control',
    clearance: 'Server Owner / Extra Owner / Whitelisted',
    syntax: '!quarantine <@user|id> [duration] [reason] / !qr / !q / !isolate / !jail / !freeze / /quarantine',
    purpose: 'Isolates suspect accounts into a dedicated, locked quarantine containment environment while backing up original roles.',
    architecture: 
`• **Dual-Quarantine Protection:** General Discord Admins cannot lift quarantine. If an unauthorized administrator manually removes the Quarantine role, both the target and the admin are quarantined immediately.
• **Manual UI Release:** Whitelisted users, Extra Owners, Server Owners, and Bot Owners can lift quarantine manually directly in Discord by removing the role.
• **Permission Enclosure:** Overrides channel permissions across all guild channels to completely isolate the user.
• **Role Preservation:** Backs up user roles into SQLite database and strips them via API.
• **Clean Restoration:** Restores saved roles and clears exploit taints completely upon release.`,
    example: '!quarantine @user 1h Suspicious behavior'
  },

  unquarantine: {
    name: 'unquarantine',
    aliases: ['unq', 'lift', 'unqr', 'unjail', 'unfreeze', 'release', 'free', 'dequarantine', 'unquarantined', 'delquarantine', 'rmquarantine', 'uniso', 'unquar', 'unquarant', 'unquaran', 'quarantineoff', 'unquarantineuser', 'pardon', 'disclose'],
    category: 'Security & Access Control',
    clearance: 'Server Owner / Extra Owner / Whitelisted',
    syntax: '!unquarantine <@user|id> / !unq / !lift / !unjail / !unfreeze / !release / !pardon / /unquarantine',
    purpose: 'Lifts quarantine isolation, restores original roles, clears database exploit taints, and notifies member.',
    architecture: 
`• **Clean Role Recovery:** Restores 100% of the member's saved non-managed roles without privilege escalation restrictions.
• **Exploit Taint Purging:** Completely removes database exploit taints, enabling legitimate staff to assign roles or admin permissions immediately after release.
• **Zero-Delay Manual Release:** Authorized staff can remove the Quarantined role directly via Discord UI without running commands.`,
    example: '!unquarantine @user'
  },

  backup: {
    name: 'backup',
    aliases: ['cloudsync', 'snapshot'],
    category: 'Server Administration',
    clearance: 'Server Owner / Extra Owner',
    syntax: '!backup create / !backup load <id> / !backup list',
    purpose: 'Creates encrypted cloud snapshots of server structure, roles, permissions, channels, and configuration.',
    architecture: 
`• **Deep Serialization:** Captures every channel attribute, role hierarchy position, and permission overwrite.
• **Cloud Dispatch:** Posts encrypted JSON payload to private cloud storage channel.
• **Instant Restore:** Rebuilds channels and roles with exact previous settings.`,
    example: '!backup create'
  },

  kick: {
    name: 'kick',
    aliases: ['k'],
    category: 'Moderation',
    clearance: 'Extra Owner',
    syntax: '!kick <@user|id> [reason]',
    purpose: 'Ejects a target member from the server. The kicked member is removed from the guild but retains the ability to rejoin via a valid invite link.',
    architecture: 
`• **Hierarchy & Authority Verification:** Asserts that the executing moderator's highest role and Athena Prime's integration role are strictly higher than all target members.
• **Pre-Action DM Notification:** Delivers an automated direct message container informing the user of the guild name, moderator, and kick reason before removing them.
• **Audit Log & Security Stamping:** Dispatches authenticated Discord REST \`DELETE /guilds/{id}/members/{user}\` with reason header, logging forensics to the server's security channel.
• **Anti-Nuke Velocity Monitor:** Tracked by the Mass Action engine. If an admin account executes multiple kicks exceeding configured thresholds (>3/10s), Athena immediately revokes their permissions, quarantines the account, and freezes the guild.`,
    example: '!kick @user Repeated spam after warning'
  },

  ban: {
    name: 'ban',
    aliases: ['b'],
    category: 'Moderation',
    clearance: 'Extra Owner',
    syntax: '!ban <@user|id> [reason] / !ban <@user|id> [delete_days] [reason]',
    purpose: 'Permanently bans a member or user snowflake ID from the guild, revokes access, and optionally purges up to 7 days of message history.',
    architecture: 
`• **Zero-Day Hierarchy Check:** Verifies that target members are subordinate in the guild role hierarchy. Prevents banning the Server Owner, Bot Owner, or Extra Owners.
• **Message History Purging:** Calls REST \`PUT /guilds/{id}/bans/{userId}\` with custom \`delete_message_seconds\` (purging recent spam/malicious payloads).
• **Database Audit & Forensics:** Records the ban into SQLite database forensics, capturing user snowflake, moderator ID, and justification.
• **Anti-Ban Wiretap Guard:** Coordinated with Athena's Raw WebSocket Wiretap (<1ms). Unauthorized burst bans trigger instant revoking of administrative credentials and emergency server lockdown.`,
    example: '!ban @user Raid advertisement'
  },

  unban: {
    name: 'unban',
    aliases: ['ub'],
    category: 'Moderation',
    clearance: 'Extra Owner',
    syntax: '!unban <userId> [reason]',
    purpose: 'Revokes an active server ban for a specified user snowflake ID, allowing them to rejoin the guild.',
    architecture: 
`• **Ban Lookup:** Queries \`GET /guilds/{id}/bans/{userId}\` to verify previous ban record and reason.
• **Direct REST Revocation:** Dispatches \`DELETE /guilds/{id}/bans/{userId}\` with audit log tracking.
• **Anti-Unban Monitoring:** Intercepted by Anti-Nuke to prevent unauthorized bulk unbanning of previously quarantined raiders.`,
    example: '!unban 123456789012345678 Appealed ban successfully'
  },

  tempban: {
    name: 'tempban',
    aliases: ['tb'],
    category: 'Moderation',
    clearance: 'Extra Owner',
    syntax: '!tempban <@user|id> <duration> [reason]',
    purpose: 'Bans a user temporarily for a specific duration (e.g. 1h, 1d, 7d), automatically unbanning them once the timer expires.',
    architecture: 
`• **Duration Parsing:** Converts time strings (s, m, h, d, w) into unix epoch millisecond timestamps.
• **Database Job Scheduler:** Inserts the scheduled unban into SQLite database with \`unban_at\` timestamp.
• **Automated Worker Daemon:** Athena's background timer evaluates active tempbans and automatically calls REST unban upon expiration with zero manual intervention.`,
    example: '!tempban @user 3d Toxicity in general chat'
  },

  timeout: {
    name: 'timeout',
    aliases: ['mute', 'm', 'to', 'silence'],
    category: 'Moderation',
    clearance: 'Extra Owner',
    syntax: '!timeout <@user|id> <duration> [reason]',
    purpose: 'Applies Discord native communication disable on a member, restricting them from sending messages, speaking in voice, or adding reactions.',
    architecture: 
`• **Discord Native REST Patch:** Sets \`communication_disabled_until\` ISO 8601 timestamp via direct REST API (up to 28 days max).
• **Role Integrity Preservation:** Unlike legacy mute roles that corrupt role hierarchies, native timeouts preserve 100% of member roles intact.
• **DM Notification & Audit:** Dispatches automated punishment notification to the user's direct messages and logs forensic details to the security channel.`,
    example: '!timeout @user 1h Heated argument in chat'
  },

  untimeout: {
    name: 'untimeout',
    aliases: ['unmute', 'um'],
    category: 'Moderation',
    clearance: 'Extra Owner',
    syntax: '!untimeout <@user|id> [reason]',
    purpose: 'Immediately lifts an active timeout or voice mute, restoring the member\'s communication privileges.',
    architecture: 
`• **REST Reset:** Sets \`communication_disabled_until\` to \`null\` on the member object via direct API.
• **Voice State Sync:** If voice-muted, clears server-mute bitfield in voice gateway.`,
    example: '!untimeout @user Apologized and agreed to rules'
  },

  warn: {
    name: 'warn',
    aliases: ['w'],
    category: 'Moderation',
    clearance: 'Extra Owner',
    syntax: '!warn <@user|id> [reason]',
    purpose: 'Issues an official warning to a member, increments their warning count in database, and triggers automated quarantine on ceiling breach.',
    architecture: 
`• **SQLite Persistence:** Writes warning record to database with guild ID, user ID, moderator ID, timestamp, and reason.
• **Escalation Engine:** Compares active warnings against guild's \`maxWarnings\` threshold (default: 3). If breached, Athena automatically engages Quarantine containment.`,
    example: '!warn @user Disrespecting community guidelines'
  },

  warnings: {
    name: 'warnings',
    aliases: ['warns'],
    category: 'Moderation',
    clearance: 'Extra Owner',
    syntax: '!warnings <@user|id>',
    purpose: 'Displays a comprehensive forensic report of all active warnings issued to a member.',
    architecture: 
`• **Database Query:** Retrieves all warning records from SQLite database and renders an interactive Components V2 card.`,
    example: '!warnings @user'
  },

  clearwarns: {
    name: 'clearwarns',
    aliases: ['cw', 'resetwarns'],
    category: 'Moderation',
    clearance: 'Extra Owner',
    syntax: '!clearwarns <@user|id>',
    purpose: 'Clears all disciplinary warnings from a member\'s database record.',
    architecture: 
`• **Database Purge:** Executes SQL DELETE for the specified user and guild ID, resetting warning escalation counter to 0.`,
    example: '!clearwarns @user'
  },

  purge: {
    name: 'purge',
    aliases: ['clear', 'c'],
    category: 'Moderation',
    clearance: 'Extra Owner',
    syntax: '!purge <count> [@user|bot|links]',
    purpose: 'Bulk deletes up to 100 messages from the channel with optional filtering for specific users, bots, or links.',
    architecture: 
`• **REST Bulk Delete:** Dispatches \`POST /channels/{id}/messages/bulk-delete\` for messages younger than 14 days.
• **Audit Spam Suppression:** Automatically suppresses redundant individual message delete event logging in audit logs to prevent gateway flooding.`,
    example: '!purge 50'
  },

  slowmode: {
    name: 'slowmode',
    aliases: ['sm'],
    category: 'Moderation',
    clearance: 'Extra Owner',
    syntax: '!slowmode <duration|off>',
    purpose: 'Sets the per-user message cooldown on the current channel from 0s up to 6 hours.',
    architecture: 
`• **Channel Patching:** Updates \`rate_limit_per_user\` attribute on the text channel via direct API.`,
    example: '!slowmode 10s'
  },

  nuke: {
    name: 'nuke',
    aliases: ['clonedelete'],
    category: 'Moderation',
    clearance: 'Extra Owner',
    syntax: '!nuke',
    purpose: 'Clones the current channel with exact permissions, topic, and category placement, then purges the original channel.',
    architecture: 
`• **Channel State Snapshot:** Clones channel permissions, category parent, topic, nsfw flag, bitrate, and slowmode.
• **Anti-Nuke Exemption:** Registers channel ID in internal Anti-Nuke state to prevent triggering false-positive channel delete strikes.`,
    example: '!nuke'
  },

  enuke: {
    name: 'enuke',
    aliases: ['emergencynuke'],
    category: 'Bot Owner Vault',
    clearance: 'Bot Owner ONLY',
    syntax: '!enuke',
    purpose: 'Opens the Emergency Nuke Control Panel (mass server wipe sequencer). Strictly restricted to registered Bot Owners.',
    architecture: 
`• **Bot Owner Exclusive Lock:** Validates \`isBotOwnerSync\` on prefix invocation AND every button interaction (\`enuke_*\`). Discord Server Owners, Extra Owners, and Administrators are strictly rejected.
• **Separate from !nuke:** \`!nuke\` clones/purges a single channel (Extra Owner / Server Owner), whereas \`!enuke\` is an irreversible Bot-Owner-only vault control panel.`,
    example: '!enuke'
  },

  massban: {
    name: 'massban',
    aliases: ['mb'],
    category: 'Moderation',
    clearance: 'Extra Owner / Server Owner',
    syntax: '!massban <user1> <user2> ... [reason]',
    purpose: 'Bans multiple users or user snowflake IDs in a single batched operation.',
    architecture: 
`• **Throttled Batching:** Executes bans sequentially with a 150ms buffer between calls to respect Discord REST rate limits.
• **Immunity Checks:** Verifies that no target is the Server Owner, Bot Owner, or Extra Owner before striking.`,
    example: '!massban @user1 @user2 Raid accounts'
  },

  masskick: {
    name: 'masskick',
    aliases: ['mk'],
    category: 'Moderation',
    clearance: 'Extra Owner / Server Owner',
    syntax: '!masskick <user1> <user2> ... [reason]',
    purpose: 'Kicks multiple users from the server in a single batched command.',
    architecture: 
`• **Sequential Pipeline:** Executes kicks with rate-limit buffers and security channel reporting.`,
    example: '!masskick @user1 @user2 Unverified accounts'
  },

  hide: {
    name: 'hide',
    aliases: ['lockview'],
    category: 'Moderation',
    clearance: 'Extra Owner',
    syntax: '!hide [#channel]',
    purpose: 'Hides a channel from @everyone by modifying permission overwrites.',
    architecture: 
`• **Permission Overwrite Manipulation:** Sets \`ViewChannel: false\` on \`@everyone\` role overwrite while leaving staff roles intact.`,
    example: '!hide #announcements'
  },

  unhide: {
    name: 'unhide',
    aliases: ['unlockview'],
    category: 'Moderation',
    clearance: 'Extra Owner',
    syntax: '!unhide [#channel]',
    purpose: 'Reveals a previously hidden channel to @everyone.',
    architecture: 
`• **Permission Overwrite Reset:** Sets \`ViewChannel: null\` or \`true\` on \`@everyone\` role overwrite.`,
    example: '!unhide #announcements'
  },

  lock: {
    name: 'lock',
    aliases: ['lockchannel'],
    category: 'Moderation',
    clearance: 'Extra Owner',
    syntax: '!lock [#channel] [reason]',
    purpose: 'Locks a channel from @everyone sending messages.',
    architecture: 
`• **Send Overwrite Guard:** Disables \`SendMessages\` and \`SendMessagesInThreads\` on \`@everyone\` overwrite.`,
    example: '!lock #chat Raid in progress'
  },

  unlock: {
    name: 'unlock',
    aliases: ['unlockchannel'],
    category: 'Moderation',
    clearance: 'Extra Owner',
    syntax: '!unlock [#channel]',
    purpose: 'Unlocks a channel, restoring @everyone sending permissions.',
    architecture: 
`• **Send Overwrite Restoration:** Restores \`SendMessages\` and \`SendMessagesInThreads\` on \`@everyone\` overwrite.`,
    example: '!unlock #chat'
  },

  addrole: {
    name: 'addrole',
    aliases: ['roleadd', 'giverole'],
    category: 'Server Administration',
    clearance: 'Extra Owner',
    syntax: '!addrole <@user|id> <@role|name|id>',
    purpose: 'Assigns a role to a member with hierarchy verification.',
    architecture: 
`• **Role Hierarchy Check:** Asserts that target role is subordinate to executor's highest role and bot's highest role.
• **Dangerous Perm Interceptor:** Restricts assignment of roles containing Administrator without Extra Owner clearance.`,
    example: '!addrole @user @Verified'
  },

  removerole: {
    name: 'removerole',
    aliases: ['roledel', 'takerole'],
    category: 'Server Administration',
    clearance: 'Extra Owner',
    syntax: '!removerole <@user|id> <@role|name|id>',
    purpose: 'Removes a specified role from a member.',
    architecture: 
`• **Hierarchy Assertion:** Verifies role position before calling REST \`DELETE /guilds/{id}/members/{user}/roles/{role}\`.`,
    example: '!removerole @user @Muted'
  },

  striproles: {
    name: 'striproles',
    aliases: ['strip', 'wipeuserroles'],
    category: 'Server Administration',
    clearance: 'Extra Owner',
    syntax: '!striproles <@user|id>',
    purpose: 'Removes all assignable roles from a member and saves them into database for recovery.',
    architecture: 
`• **Cache & Bulk Removal:** Collects all roles below bot's highest role, saves IDs to database, and strips them via REST.`,
    example: '!striproles @user'
  },

  autorole: {
    name: 'autorole',
    aliases: ['joinrole'],
    category: 'Server Administration',
    clearance: 'Extra Owner',
    syntax: '!autorole [add|remove|list] @role',
    purpose: 'Configures automated role assignment for new members joining the server.',
    architecture: 
`• **Database Configuration:** Role IDs are stored in SQLite configuration.
• **Join Interceptor:** Intercepted in \`guildMemberAdd\` with safety checks preventing dangerous roles from being auto-assigned.`,
    example: '!autorole add @Member'
  },

  ticket: {
    name: 'ticket',
    aliases: ['newticket', 'tickets'],
    category: 'Community & Engagement',
    clearance: 'Extra Owner (Setup & AI Toggle) / Public (Opening Tickets)',
    syntax: '!ticket setup <#category> <@staffRole> [ai_on] | !ticket log <#channel> | !ticket export | !ticket claim | !ticket lock/unlock | !ticket add/remove @user | !close',
    purpose: 'Support ticket system featuring dual text & voice channel provisioning, forensic transcript auto-exports, and AI triage.',
    architecture: 
`• **Dual Text & Voice Channel Provisioning:** Every ticket creation automatically provisions BOTH a private text channel (\`ticket-XXXX\`) AND an associated private voice room (\`Ticket XXXX VC\`) under the configured category, with synchronized permission overrides for member and staff.
• **Automated Forensic Transcript Auto-Export Engine:** When a ticket is closed (via \`!close\` or \`Close Ticket\` button), Athena fetches all messages chronologically (up to 1,000 messages) and compiles:
  - High-fidelity **HTML interactive transcripts** with dark cyber styling, searchable timeline, avatars, code blocks, embeds, and attachments.
  - Complete **UTF-8 TXT archive** with precise ISO timestamps and user IDs.
  - Automatically dispatches copies to:
    1. **Server Owner DM**
    2. **Assigned / Claimed Staff DM**
    3. **Ticket Closer DM**
    4. **Ticket Creator (Member) DM** (as their official resolution receipt)
    5. **Dedicated Ticket Log Channel** (\`!ticket log <#channel>\`)
• **Staff Pulse Quota Telemetry:** Resolving or claiming tickets automatically credits staff activity in the Staff Pulse matrix (\`db.recordStaffAction\`).
• **In-Ticket Controls & Modals:** Includes live claiming (\`!ticket claim\`), member message locking (\`!ticket lock\`), member access management (\`!ticket add @user\`, \`!ticket remove @user\`), and on-demand live exports (\`!ticket export\`).
• **Smart Ban Appeals & AI Triage (!ticket ai on|off):** Toggles neural ticket classification. When enabled, prompts users with an appeal/inquiry modal, categorizes urgency (Ban Appeal, Billing, Bug Report, Harassment), and posts an executive summary for staff.`,
    example: '!ticket setup #tickets @Staff ai_on'
  },

  close: {
    name: 'close',
    aliases: ['ticketclose', 'resolve'],
    category: 'Community & Engagement',
    clearance: 'Public (Ticket Participants & Staff)',
    syntax: '!close',
    purpose: 'Resolves the active support ticket, auto-exports forensic HTML and TXT transcripts to owner and staff, and deletes paired channels.',
    architecture: 
`• **Forensic Conversation Capture:** Before channel termination, captures up to 1,000 messages with iterative pagination in strict chronological order.
• **Automatic Multi-Party Dispatch:** Dispatches copies of the full conversation (HTML interactive viewer and plain-text UTF-8 archive) to:
  - Server Owner DM
  - Assigned / Claimed Staff DM
  - Ticket Closer DM
  - Ticket Creator (Member) DM
  - Dedicated Log Channel (\`!ticket log <#channel>\`)
• **Staff Pulse Telemetry:** Directly records staff activity quota in the Staff Pulse matrix (\`db.recordStaffAction\`).
• **Paired Channel Obliteration:** Safely deletes both the text channel and associated voice channel after file transfers settle.`,
    example: '!close'
  },

  ticketpanel: {
    name: 'ticketpanel',
    aliases: ['tp', 'ticket-panel', 'ticketmgr'],
    category: 'Community & Engagement',
    clearance: 'Extra Owner',
    syntax: '!ticketpanel',
    purpose: 'Interactive visual Ticket Panel Manager dashboard with real-time UI controls to customize and deploy bespoke ticket panels with paired voice rooms.',
    architecture: 
`• **Interactive Manager UI:** Running \`!ticketpanel\` opens the management control panel in Discord (\`updateManagerMessage\`) with buttons, select menus, and modals to customize settings in real-time.
• **Visual Customization Modals:** 
  - \`Edit Title & Desc\` (\`tp_edit_text\`): Customize the panel's title, greeting, and support guidelines.
  - \`Edit Media & Placeholder\` (\`tp_edit_media\`): Configure banner image URLs, thumbnail URLs, and dropdown placeholder text (supports direct Pinterest \`pin.it\` master extraction).
• **Dropdown Reasons Builder (\`tp_add_option\` / \`tp_reset_options\`):** Allows admins to add custom ticket category reasons (e.g. "General Support", "Billing & Store", "Ban Appeal", "Report User"). When options exist, the deployed panel automatically uses a Discord String Select Menu instead of a basic button!
• **Target Channel & Transcript Archive Selectors:**
  - \`Target Channel\` (\`tp_target_channel\`): Pick any specific text channel to deploy the panel into.
  - \`Transcript Archive Channel\` (\`tp_log_channel\`): Designate the dedicated channel for auto-exported conversation archives.
  - \`Closing Roles\` (\`tp_close_roles\`): Select specific staff roles authorized to close tickets.
• **Dual Text & Voice Channel Architecture:** Panels automatically trigger the creation of synchronized paired text and voice rooms upon ticket launch.`,
    example: '!ticketpanel'
  },

  rate: {
    name: 'rate',
    aliases: ['edit', 'rateedit', 'editrate', 'rate-edit'],
    category: 'Community & Engagement',
    clearance: 'Extra Owner (Channel Binding) / Public (Rating Edits)',
    syntax: '!rate <#channel | channel_id> (Bind Channel) | !rate <attachment | url> (Submit Edit)',
    purpose: 'Community Edit Rating System with interactive 1-5 star voting cards, author stats, and designated channel binding.',
    architecture: 
`• **Channel Binding (!rate <#channel>):** Server Administrators bind the designated edit rating channel by running \`!rate <#channel>\` (or \`!rate <channelId>\` / \`!rateedit <#channel>\`). Athena saves the channel ID to SQLite via \`db.setRateChannel(guildId, channelId)\`.
• **Enforced Channel Isolation:** Once configured, submitting edits and rating cards is restricted exclusively to the bound channel, keeping server chat clean.
• **Interactive Rating Panel:** When a member shares their edit with an attachment or URL, Athena replies with the Components V2 "RATE USER'S EDIT" container featuring dynamic 1-5 star buttons (\`rate_edit_1\` through \`rate_edit_5\`) and a Remove button (\`rate_edit_delete\`).
• **Live Vote Aggregation:** Stores votes dynamically in SQLite (\`db.createEditRating\`), updating the average rating (/5), total vote counter, and latest voter list in real time.
• **Rating Leaderboard:** The top-rated server edits and creators are ranked and displayed via \`!ratelb\` / \`!editlb\`.`,
    example: '!rate #edits'
  },

  chess: {
    name: 'chess',
    aliases: ['chessgame'],
    category: 'Community & Games',
    clearance: 'Public (Everyone)',
    syntax: '!chess / !chess ai [bot] / !chess engine / !chess @user / !chess theme / !chess stop',
    purpose: 'Interactive Grandmaster Chess Engine Matrix featuring 11 advanced AI engines, PvP matches, themes & real-time board rendering.',
    architecture: 
`• **The 11 Advanced Chess Engines & Personalities:**
  - **Stockfish 16.1 (Ultra GM • 3550 ELO):** Peak open-source calculation at depth 15.
  - **Mittens 🐾 (Menace Cat • 3600+ ELO):** Sinister Chess.com cat bot with terrifying quotes on every move.
  - **AlphaZero (DeepMind • 3500 ELO):** Intuitive dynamic sacrifices & positional harmony.
  - **Torch 1.0 (Chess.com • 3420 ELO):** Relentless king hunting and central tactical breakthroughs.
  - **Leela Chess Zero (LCZero • 3450 ELO):** Self-learning neural net with suffocating positional squeeze.
  - **Stockfish 15 (Grandmaster • 3200 ELO):** High-speed classic NNUE engine calculating razor-sharp lines.
  - **Komodo Dragon 3.3 (World Champ • 3350 ELO):** Positional software champion with dynamic counterplay.
  - **Magnus Carlsen AI (Champion • 2882 ELO):** Endgame grinding and subtle positional squeeze.
  - **Hikaru Nakamura AI (Blitz King • 2875 ELO):** Lightning-fast tactical fireworks and venomous king attacks.
  - **Stockfish 11 (Master • 2500 ELO):** Accessible club-level classical engine.
  - **Martin (Chess.com Coach • 250 ELO):** Beloved goofy dad bot with 65% blunder rate and hilarious dad jokes.
• **100% Public Access:**
  - All chess subcommands (\`!chess ai\`, \`!chess engine\`, \`!chess theme\`, \`!chess @user\`, \`!chess stop\`) are completely public for all server members.
• **Interactive Engine Dropdown (\`!chess engine\` / \`!chess bot\`):**
  - Interactive Components V2 string select menu allowing any player to choose or switch the server engine.
• **Instant Zero-Latency Minimax Fallback:**
  - Integrated in-memory alpha-beta pruning minimax evaluator guarantees <100ms move calculation if cloud APIs lag or fail, eliminating move undos.
• **Seamless Chat Move Interception:**
  - Intelligent regex token parser distinguishes chess moves from conversational chat, preventing accidental deletion of regular messages.`,
    example: '!chess ai mittens'
  },

  news: {
    name: 'news',
    aliases: ['rss', 'newsfeed', 'feeds'],
    category: 'Utility & Automation',
    clearance: 'Extra Owner',
    syntax: '!news setup <#channel> [@pingRole] | !news add <preset|url> | !news list | !news remove <url> | !news disable (Also supports /news)',
    purpose: 'Automated RSS news feed syndication engine that monitors global and regional news outlets (Sun News, Polimer News, BBC, Tech, Al Jazeera, CNN) or custom RSS feeds and broadcasts updates with image embeds.',
    architecture: 
`• **Dual Prefix & Slash Execution:** Fully supported via BOTH prefix commands (\`!news setup\`, \`!news add\`, \`!news list\`, \`!news remove\`, \`!news disable\`) and slash commands (\`/news\`).
• **Channel & Role Binding:** Administrators bind the destination channel and optional alert ping role using \`!news setup <#channel> [@role]\`. State is permanently saved in SQLite via \`db.setNewsSetup(guildId, channelId, roleId)\`.
• **Preset & Custom RSS Parsing:** Built-in fast XML parser monitors pre-configured reputable sources (\`Sun News\`, \`Polimer News\`, \`BBC World News\`, \`BBC Tech\`, \`Al Jazeera\`, \`CNN\`) or any custom valid RSS XML URL. Feeds are saved via \`db.addNewsFeed(guildId, name, url)\` (up to 5 feeds per server).
• **Autonomous Background Cron Job (\`newsJob.js\`):** Runs every 3 minutes, tracking processed articles via GUID hash memory (\`db.updateNewsGuids\`, capped at 200 GUIDs) to guarantee zero duplicate announcements.
• **Clean Deactivation:** \`!news disable\` or \`/news disable\` safely purges feed subscriptions and resets channel bindings via \`db.setNewsSetup(guildId, null, null)\`.`,
    example: '!news setup #news-feed @NewsAlerts'
  },

  welcome: {
    name: 'welcome',
    aliases: ['welcomer', 'greet'],
    category: 'Community & Engagement',
    clearance: 'Extra Owner',
    syntax: '!welcome',
    purpose: 'Interactive visual builder for join greetings with full dynamic placeholder interpolation and MP4-to-GIF conversion.',
    architecture: 
`• **Interactive Control Dashboard:** Running !welcome launches an interactive Components V2 manager panel with buttons for Top Text, Author, Title, Description, Media, Footer, Avatar Positioning, and Name Formatting (embed colors automatically inherit the server's accent theme via !accent).
• **Comprehensive Placeholder Suite:** Injects live variables at dispatch time:
  - Member counts: \`{membercount}\`, \`{member_count}\`, \`{members}\`, \`{count}\`, \`{server.membercount}\`
  - Ordinal numbers: \`{ordinal}\`, \`{ordinal_count}\` (e.g. \`1st\`, \`142nd\`)
  - User details: \`{user}\`, \`{username}\`, \`{displayname}\`, \`{nickname}\`, \`{tag}\`, \`{userid}\`, \`{avatar}\`
  - Timestamps: \`{created}\`, \`{joined}\`
  - Server metadata: \`{server}\`, \`{serverid}\`, \`{server.icon}\`, \`{owner}\`, \`{boosts}\`, \`{tier}\`, \`{roles}\`, \`{channels}\`
• **Resilient Delivery:** Automatically falls back to Discord REST fetch(channelId) if channel is not cached.
• **Universal Media & Direct Pinterest Support:** Accepts direct image URLs, animated GIFs, dynamic placeholders (\`{avatar}\`, \`{server.icon}\`), and direct Pinterest links (\`pin.it\` or \`pinterest.com/pin/...\`) for Large Image, Thumbnail, Author Icon, and Footer Icon. Explicit Author/Footer Icons always render (even with blank text or \`avatarPos\` set), panel displays icon status, modals defer before media resolution, auto-replace stale cached files, warn on invalid/unreachable URLs, and accept \`none\`/\`off\`/\`clear\` to remove.
• **Clean Embed Text:** Automatically strips markdown links and raw \`<@id>\` mentions inside Author and Footer text so \`user_link\`/\`nick_link\` formats stay clean.`,
    example: '!welcome'
  },

  leave: {
    name: 'leave',
    aliases: ['farewell', 'goodbye'],
    category: 'Community & Engagement',
    clearance: 'Extra Owner',
    syntax: '!leave',
    purpose: 'Interactive visual builder for departure messages when members exit the server.',
    architecture: 
`• **Interactive Control Dashboard:** Running !leave launches an interactive Components V2 manager panel mirroring the welcome builder.
• **Departure Details Intelligence:** 1-Click **Toggle Details** button displays member join timestamp (\`{joined}\`), account creation age (\`{created}\`), and real-time leave reason (\`{reason}\`) together at once.
• **Real-Time Departure Reason Detection:** Automatically detects whether member left voluntarily (\`Left on will\`), was kicked (\`Kicked by <executor>\`), or was banned (\`Banned by <executor>\`) using in-memory audit ring buffers and live REST audit lookups.
• **Shared Interpolation Engine:** Shares resolvePlaceholders to dynamically inject \`{membercount}\`, \`{user}\`, \`{username}\`, \`{server}\`, \`{created}\`, \`{joined}\`, \`{reason}\`, and server statistics into farewell announcements.
• **Gateway Trigger:** Evaluated instantly inside guildMemberRemove alongside server logging.`,
    example: '!leave'
  },
  serverstats: {
    name: 'serverstats',
    aliases: ['statsvc', 'membercountvc', 'statsetup', 'membercount'],
    category: 'Utility & Statistics',
    clearance: 'Extra Owner',
    syntax: '!serverstats <setup [status|classic]|refresh|config <font>|disable>',
    purpose: 'Deploys dynamic, locked voice channels that continuously display real-time server member counts, voice activity, and bot counts.',
    architecture: 
`• **Dual-Mode Architecture:**
  - **Mode 1: Voice Status Subtitles (\`!serverstats setup status\`):** Compact 2-channel layout (\`Server Statistics\` & \`Voice Statistics\`) utilizing Discord's voice status subtitles endpoint with animated bouncing hearts (<a:4964bouncingheart:1574534881776640010>). Displays Online, Members, Bots, VC Users, Active VC, and Server Boosts with zero channel rename limits.
  - **Mode 2: Classic Renamed Channels (\`!serverstats setup classic\`):** 3-channel layout (\`Members\`, \`Bots\`, \`Server Booster\`) supporting 8 custom typography fonts.
• **1-Click Mode Switcher & Auto-Migration:** Instantly toggle between modes on the interactive dashboard; obsolete channels are wiped cleanly without ghost residue.
• **Automatic Background Sync:** Unified 6-minute background refresh loop updating statistics while strictly respecting Discord API rate limits.
• **Database State:** Persisted in SQLite via db.saveServerStats and synchronized with cloud backups.`,
    example: '!serverstats setup status'
  },

  serverlogs: {
    name: 'serverlogs',
    aliases: ['slogs', 'logchannel', 'auditlogs', 'serverlog'],
    category: 'Utility & Logging',
    clearance: 'Extra Owner',
    syntax: '!serverlogs <setup|bind <#channel>|module <name> <#channel|on|off|clear>|test|disable>',
    purpose: 'Automated 13-module server audit logger (joins, leaves, kicks, bans, message deletes/edits, invites, channels, voice, roles, server, emojis, webhooks) with auto-creation and per-module routing.',
    architecture: 
`• **Dual Deployment & Routing:** 
  - Auto-Create (\`!serverlogs setup\`): Deploys a private staff-only \`server-logs\` channel under \`Logs\` and enables logging immediately.
  - Bind Existing (\`!serverlogs bind <#channel>\`): Binds any pre-existing text channel for default routing.
  - Per-Module Routing (\`!serverlogs module <name> <#channel|on|off|clear>\`): Route specific modules (e.g. \`leaves\`, \`invites\`, \`msgDeletes\`, \`joins\`, \`voice\`) independently or toggle them.
• **Reliable Delivery & Attribution:** Never wipes log channels on transient Discord HTTP 429/500 timeouts, keeps critical logs (\`joins\`, \`leaves\`, \`invites\`, \`bans\`, \`kicks\`, \`msgDeletes\`) flowing cleanly, and attributes executors with nickname links.
• **Combat Rate-Limit Shield:** Pauses noisy structural churn (\`channels\`, \`roles\`, \`webhooks\`, \`server\`) during active anti-nuke lockdowns without blacking out member/moderation telemetry.`,
    example: '!serverlogs module leaves #leave-logs'
  },

  vcstatus: {
    name: 'vcstatus',
    aliases: ['setvcstatus', 'vcstat', 'vcs'],
    category: 'Voice & Utility',
    clearance: 'Extra Owner (or VC-permitted users when off)',
    syntax: '!vcstatus <on|off|set <text>|clear>',
    purpose: 'Controls Athena\'s automatic rotating Home VC status and lets authorized VC users set their own custom status once auto-updates are turned off.',
    architecture:
`• **Auto Mode (\`!vcstatus on\`):** Rotates server health, ping, and uptime subtitles on Athena\'s active Voice Channel automatically.
• **Manual / Custom Mode (\`!vcstatus off\`):** Stops Athena from modifying or wiping your Voice Channel status so you can edit it natively in Discord or lock in a custom status.
• **Custom Bot VC Status (\`!vcstatus set <text>\` / \`!vcstatus <text>\` / \`!vcstatus clear\`):** Once turned off, any Extra Owner or member with Voice Status / Move / Manage Channel permissions can set or clear a persistent custom status on Athena\'s VC.`,
    example: '!vcstatus set Late Night Hangout'
  },

  pinterest: {
    name: 'pinterest',
    aliases: ['pin', 'pinit', 'pintrest'],
    category: 'Media & Utility',
    clearance: '@everyone (Standard User)',
    syntax: '!pinterest <link> (or !pin <link>, or reply to a message with !pin)',
    purpose: 'Fetches, extracts, and delivers uncompressed original high-resolution images and MP4 videos from any Pinterest link or short URL (pin.it).',
    architecture: 
`• **Multi-Format Ingestion:** Supports standard pin URLs (pinterest.com/pin/...), short redirect URLs (pin.it/...), and direct pinimg links.
• **Full-Resolution Upgrade Engine:** Automatically inspects page metadata and upgrades resized preview thumbnails (736x, 564x, 236x) to original uncompressed master files (/originals/).
• **Video & Image Extraction:** Dynamically detects whether a pin contains an MP4 video (v.pinimg.com) or static/animated image asset.
• **Direct Discord Upload Pipeline:** Downloads media buffer and attaches it directly via AttachmentBuilder, bypassing hotlink blocks and guaranteeing permanent preview rendering.
• **1-Click Download Button:** Every extracted pin embeds an instant 1-click Download Image / Download Video button for effortless direct downloads.
• **Universal Cross-Bot Integration:** Paste direct Pinterest links (pin.it or pinterest.com) into any image button or modal across Athena (!welcome, !leave, !ticketpanel, !announce, !aiannounce, !autoreply, and Studio) and Athena will automatically extract and render the uncompressed master media seamlessly.
• **Reply-Aware Invocation:** Automatically parses replied messages when invoked via !pin as a Discord reply.`,
    example: '!pinterest https://pin.it/5gq1j4x'
  },

  weather: {
    name: 'weather',
    aliases: ['wtr', 'climate', 'forecast', 'temp', 'temperature'],
    category: 'Media & Utility',
    clearance: '@everyone (Standard User)',
    syntax: '!weather <city | country | coordinates | google_maps_url> (or !wtr, !climate, !forecast, !temp, !temperature, /weather)',
    purpose: 'Live global weather reconnaissance with real-time Equirectangular satellite world map projection and 3-day meteorological forecast.',
    architecture:
`• **Universal Location & Coordinates Engine:**
  - Accepts any location globally: city name, country, ISO code, latitude/longitude coordinates (e.g., 13.0827, 80.2707), or raw Google Maps links.
  - Automatically parses and extracts target coordinates from standard and shortened Google Maps URLs (maps.google.com, maps.app.goo.gl).
• **Canvas Equirectangular Satellite World Map HUD:**
  - Renders a 1000x500 high-resolution satellite world map with high-precision radar crosshairs centered directly on target coordinates.
  - Features an animated target lock ring, cyan glowing target beacon, and telemetry text repositioned cleanly in the lower open ocean without obstructing Northern landmasses.
• **Atmospheric & Solar Telemetry Suite:**
  - Real-time current temperature (°C and °F), feels-like index, humidity, wind velocity and direction, UV index, pressure, and visibility.
  - 3-day meteorological forecast with daily max/min temperatures and condition summaries.
  - Solar and lunar cycle indicators (sunrise, sunset, moon illumination).`,
    example: '!wtr Tokyo'
  },

  image: {
    name: 'image',
    aliases: ['pic', 'img', 'photo', 'picture', 'searchimg'],
    category: 'Media & Utility',
    clearance: '@everyone (Standard User)',
    syntax: '!image <query> (or !pic, !img, !photo, !picture, !searchimg, /image)',
    purpose: 'Real-time web image search retrieving actual authentic high-resolution pictures from the internet with interactive multi-page browsing.',
    architecture:
`• **Live Web Scraping & Multi-Engine Aggregation:**
  - Queries real-time internet search engines to discover and extract authentic web photos for any search term (e.g. cat, worldmap, fog, car, cm of tn, biden).
  - Automatically filters corrupted or dead thumbnails and resolves direct CDN image sources.
• **70+ Image Pool & Dynamic Shuffling:**
  - Simultaneously retrieves and pools dozens of high-res images per search query.
  - Dynamic index shuffling prevents repetitive result sequences across consecutive searches.
• **Interactive Browsing & Fail-Safe Pagination:**
  - Browse results using \`◀ Previous\` and \`Next ▶\` buttons directly inside Discord.
  - \`[Random]\` button for rapid discovery and \`[Fresh Batch]\` button to pull brand new pictures on demand.
  - Auto-recovering session manager ensures interactive buttons remain fully responsive even if sessions age.
• **Direct Source Inspection:**
  - Every picture result includes an external web button linking directly to the full-resolution asset on the host domain.
• **Conversational AI Synthesis:**
  - Athena's AI guide naturally triggers this engine when users ask for pictures in chat (@Athena picture of cat).`,
    example: '!pic cat'
  },

  intro: {
    name: 'intro',
    aliases: ['introduce', 'intropanel', 'setintro', 'myintro', 'introcard', 'introduction', 'introductions', 'editintro', 'viewintro', 'memberintro', 'discordcard'],
    category: 'Community & Profiles',
    clearance: '@everyone (View/Create) · Extra Owner (Setup/Panel)',
    syntax: '!intro [create | view @user | setup #channel | config | disable]',
    purpose: 'Streamlined 1-step community introduction system collecting Nickname, About Me, Hobbies, Favorite Games, and Favorite Foods to render an emerald Discord intro card with the active server logo globally and the member avatar.',
    architecture:
`• **Concise 1-Step 5-Field Modal:**
  - Collects Nickname (prefilled from server display name), About Me, Hobbies, Favorite Games, and Favorite Foods in one fast popup while automatically pulling the member's \`@username\`, avatar, and presence status from Discord.
• **Global Emerald Card Composition (assets/intro_card_template_v2.jpg):**
  - Renders the active guild's server icon dynamically in the top-left header, Discord brand badge top-right, glowing emerald portrait frame with live status indicator, and structured 2x2 chip grids for Hobbies, Favorite Games, and Favorite Foods.
• **Persistent Sticky Channel Panel & Interactive Wave Counter:**
  - Admins bind an introductions channel once via ID; cards post cleanly with Wave Hello reactions and an Introduce Yourself button that pre-fills saved answers for updates.`,
    example: '!intro setup #introductions'
  },

  stock: {
    name: 'stock',
    aliases: ['stocks', 'market', 'stockmarket', 'ticker', 'share', 'shares'],
    category: 'Finance & Utility',
    clearance: '@everyone (Standard User)',
    syntax: '!stock [symbol] (or !market, !stocks, !ticker <symbol>, /stock [symbol])',
    purpose: 'Universal stock, ETF, and cryptocurrency telemetry engine with terminal-grade Canvas charts, autonomous self-learning database, and market intelligence.',
    architecture:
`• **Dual-Mode Telemetry Rendering:**
  - **Global Market Overview Mode (!stock / !market):** Renders a master 6-index telemetry dashboard (S&P 500, NASDAQ, Dow Jones, NIFTY 50, Bitcoin, Ethereum) with individual mini sparklines plus mega-caps ticker tape.
  - **Single Stock Telemetry Mode (!stock <symbol>):** Renders a widescreen Canvas terminal card with smooth Bezier price curve, day range slider, 52-week range slider, 24h volume, and sentiment gauge.
• **4-Tier Autonomous Self-Learning Resolver:**
  - **Tier 1 (Persistent DB):** O(1) instant resolution for previously queried or indexed tickers in SQLite.
  - **Tier 2 (Candidate Suffixes):** Probes global exchange suffixes (.NS, .BO, -USD, -USDT, =F, =X, .L, .TO, .DE, .T, .HK, .AX).
  - **Tier 3 (Live Yahoo Search):** Real-time multi-market search indexing 100,000+ global assets.
  - **Tier 4 (Neural AI Rebrand Dissector):** Autonomously deciphers corporate restructurings, ticker migrations (e.g. Zomato -> ETERNAL.NS, Tata Motors -> TMCV.NS, FB -> META), and day-1 IPOs.
• **Dynamic Multi-Currency Auto-Formatting:**
  - Auto-formats all financial outputs with proper currency symbols (₹ for INR, $ for USD, € for EUR, £ for GBP, ¥ for JPY).
• **Interactive Discord Components V2 Controls:**
  - 1-click \`Symbols Directory\` button to browse categories and search tickers.
  - 1-click \`Refresh\` button to update quotes and charts in place.
  - 1-click \`AI Breakdown\` button for instant technical and fundamental analysis.
  - 1-click \`News\` button for live financial catalysts and verified press links.
• **Mandatory Risk Transparency Notice:**
  - Prominently states on every image and embed that Athena can make mistakes, quotes may be delayed, and insights do not constitute financial advice.`,
    example: '!stock NVDA'
  },

  stockai: {
    name: 'stockai',
    aliases: ['stockexplain', 'marketai', 'stai'],
    category: 'Finance & Utility',
    clearance: '@everyone (Standard User)',
    syntax: '!stockai <question or topic or symbol>',
    purpose: 'AI-powered quantitative financial analyst providing in-depth market explanations, earnings breakdowns, and valuation concepts.',
    architecture:
`• **Context-Enriched Financial AI:**
  - Automatically detects mentioned tickers, pulling live quotes and recent news headlines to ground the AI response in real market reality.
  - Analyzes macroeconomic indicators, Federal Reserve interest rate policy, earnings reports, valuation metrics (P/E, PEG), and key technical support/resistance levels.
• **Grey Markdown Formatting:**
  - Outputs strictly in Discord small grey text (-# ) with bold-underlined headers for clean readability.
• **Strict Risk Disclaimer:**
  - Prominently reminds users that Athena can make mistakes and AI insights are for informational/educational purposes only.`,
    example: '!stockai why did tech drop today?'
  },

  stockchannel: {
    name: 'stockchannel',
    aliases: ['dailystock', 'setstockchannel', 'stockalert'],
    category: 'Automation & Finance',
    clearance: 'Extra Owner',
    syntax: '!stockchannel <set <#channel> | disable | status | test>',
    purpose: 'Configures an automated daily morning stock market intelligence briefing and Canvas image upload channel.',
    architecture:
`• **Database Snowflake ID Ground-Truth:**
  - Stores and resolves target channel strictly via Discord Snowflake ID in SQLite, immune to channel renaming or display spoofing.
• **Automated Daily Dispatch Daemon:**
  - Background daemon checks every 60 seconds; dispatches automatically at US Market Open (09:30 AM EST / 14:30 UTC).
  - Generates the World Market Pulse dashboard image and compiles the morning narrative.
• **Instant Test & Status Directives:**
  - \`!stockchannel test\`: Immediately generates and uploads today's market briefing into the configured channel.
  - \`!stockchannel status\`: Reports current binding and last sent timestamp.`,
    example: '!stockchannel set #stock-market'
  },

  movers: {
    name: 'movers',
    aliases: ['topmovers', 'gainers', 'losers', 'marketmovers'],
    category: 'Finance & Utility',
    clearance: '@everyone (Standard User)',
    syntax: '!movers / !topmovers / !gainers / !losers',
    purpose: 'Real-time market volatility and momentum scanner across mega-cap equities and major cryptocurrencies.',
    architecture:
`• **Real-Time Cross-Asset Velocity Scan:**
  - Evaluates live percentage changes across major equity indices, mega-caps (NVDA, AAPL, MSFT, TSLA, GOOGL, AMZN), and top cryptocurrencies (BTC, ETH, SOL).
  - Automatically partitions assets into **Top Gainers (Momentum Leaders)** and **Top Decliners (Volatility Pullbacks)**.
• **Instant Navigation Buttons:**
  - Embedded Component V2 buttons allow instant toggling between Global Market Pulse, Crypto Pulse, and full financial suite guidance.
• **Risk Disclaimer:**
  - Prominently reminds users that Athena can make mistakes and market data may experience network delays.`,
    example: '!movers'
  },

  crypto: {
    name: 'crypto',
    aliases: ['cryptocurrency', 'coin', 'btc', 'eth'],
    category: 'Finance & Utility',
    clearance: '@everyone (Standard User)',
    syntax: '!crypto [coin] (or !btc, !eth, !coin <symbol>)',
    purpose: 'Dedicated cryptocurrency market telemetry and Canvas price action charts.',
    architecture:
`• **Universal Cryptocurrency Resolution:**
  - Automatically resolves crypto symbols (e.g., BTC, ETH, SOL, DOGE, XRP) against standard USD quote pairs.
  - Defaults to Bitcoin (BTC-USD) if invoked without arguments.
• **Widescreen Canvas Charts & Range Sliders:**
  - Generates high-resolution price action curves with 24h range, 52-week range, volume, and sentiment gauge.
• **Risk Disclaimer:**
  - Prominently warns that crypto markets are volatile and quotes are for informational purposes only.`,
    example: '!crypto SOL'
  },

  stocknews: {
    name: 'stocknews',
    aliases: ['marketnews', 'financenews'],
    category: 'Finance & Utility',
    clearance: '@everyone (Standard User)',
    syntax: '!stocknews [symbol/topic] (or !marketnews)',
    purpose: 'Real-time financial press wiretap aggregating breaking news and market catalysts.',
    architecture:
`• **Direct Financial Press Aggregation:**
  - Queries live financial news engines to pull headlines, publishers, and verified URLs (Bloomberg, Reuters, Yahoo Finance, Motley Fool).
  - Relative Discord timestamps (<t:...:R>) display exactly when news broke.
• **Targeted Ticker News & Macro Catalyst Search:**
  - Search news for any specific company (\`!stocknews NVDA\`, \`!stocknews TSLA\`) or the general market (\`!stocknews\`).
• **Risk Disclaimer:**
  - Prominently highlights that news summaries are for informational purposes only.`,
    example: '!stocknews NVDA'
  },

  symbols: {
    name: 'symbols',
    aliases: ['symbollist', 'tickers', 'tickerlist', 'stocksymbols', 'marketlist', 'symlist'],
    category: 'Finance & Utility',
    clearance: '@everyone (Standard User)',
    syntax: '!symbols [query/category] (or /symbols [query])',
    purpose: 'Universal symbol directory, autonomous ticker registry, and real-time search covering every publicly traded asset worldwide.',
    architecture:
`• **Universal Asset Resolution:**
  - Full support for Indian equities (NSE/BSE like TCS, RELIANCE, INFY, TATAMOTORS, SBIN, ETERNAL/ZOMATO, SWIGGY, HYUNDAI), US tech titans (NVDA, AAPL, MSFT, TSLA, GOOGL), crypto (BTC, ETH, SOL), commodities (GOLD, SILVER, CRUDE, NATGAS), and global indices (NIFTY, SENSEX, SP500, NASDAQ).
• **Trending & Newly Discovered Tickers Directory:**
  - Dedicated interactive tab (\`!symbols trending\`) tracking real-time newly listed IPOs, active market movers, and corporate ticker migrations auto-discovered and indexed in SQLite.
• **Real-Time Dynamic Symbol Search:**
  - Queries global financial search engines in real time to find exact symbols, exchange codes, and asset classes from company names or keywords (e.g. \`!symbols Tata\`, \`!symbols Adani\`, \`!symbols Palantir\`, \`!symbols Swiggy\`).
• **Autonomous Background Synchronizer:**
  - Proactively queries trending exchange feeds across India and US markets every 2 hours, automatically updating the dynamic database without requiring bot restarts.
• **Interactive Categorized Directory:**
  - Interactive Component V2 buttons allow 1-click tab switching across Overview, Trending & New, India (NSE/BSE), US Tech & AI, Cryptocurrencies, and Commodities/Macro.
• **Risk Disclaimer:**
  - Reminds users that Athena can make mistakes and quotes are for educational/informational purposes only.`,
    example: '!symbols trending'
  },

  nifty: {
    name: 'nifty',
    aliases: ['nifty50', 'n50', 'nse', 'nse50', 'indmarket', 'indianmarket'],
    category: 'Finance & Utility',
    clearance: '@everyone (Standard User)',
    syntax: '!nifty [50|bank|sensex|it|vix] (or /nifty [index])',
    purpose: 'Flagship Indian Benchmark Index telemetry terminal with high-resolution Canvas charts, live market session detector, and Classic Intraday Pivot Points.',
    architecture:
`• **Universal Indian Benchmark Engine:**
  - Tracks live price action, net change, percentage shift, day high/low, and 52-week boundaries for India's premier benchmark index (NIFTY 50 / ^NSEI).
• **Classic Pivot Points Matrix:**
  - Automatically calculates intraday mathematical pivot levels (Pivot P = (H + L + C) / 3, Resistance R1 = 2P - L, Support S1 = 2P - H) for professional Dalal Street traders.
• **Live Indian Market Session Sentry:**
  - Tracks operational IST session state: Pre-Market (09:00 - 09:15 IST), Regular Trading (09:15 - 15:30 IST), Post-Market (15:40 - 16:00 IST), and Weekend / Holiday status.
• **High-Resolution Canvas Terminal:**
  - Widescreen 1100x600 Canvas image with official index badges (N50), official logos, smooth Bezier curves, and terminal-grade styling.
• **Interactive Component V2 Sector Switcher:**
  - One-click buttons to instantly toggle between NIFTY 50, Bank Nifty, BSE Sensex, Nifty IT, and India VIX.`,
    example: '!nifty'
  },

  banknifty: {
    name: 'banknifty',
    aliases: ['niftybank', 'bnifty', 'bankn50'],
    category: 'Finance & Utility',
    clearance: '@everyone (Standard User)',
    syntax: '!banknifty (or /banknifty)',
    purpose: 'Dedicated banking sector benchmark index telemetry and Classic Pivot Points for India\'s banking leaders (^NSEBANK).',
    architecture:
`• **Banking Sector Telemetry:**
  - Real-time price action for Bank Nifty comprising India\'s top banking institutions (HDFC Bank, ICICI Bank, SBI, Axis Bank, Kotak).
• **Intraday Pivot Levels & Risk Gauge:**
  - Computes Classic Pivot (P), Resistance 1 (R1), and Support 1 (S1) directly on the Canvas terminal card.
• **Interactive Sector Switcher:**
  - Instantly pivot between Bank Nifty, NIFTY 50, BSE Sensex, Nifty IT, and India VIX via interactive buttons.`,
    example: '!banknifty'
  },

  sensex: {
    name: 'sensex',
    aliases: ['bse', 'bsesensex', 'bse30'],
    category: 'Finance & Utility',
    clearance: '@everyone (Standard User)',
    syntax: '!sensex (or /sensex)',
    purpose: 'Live Bombay Stock Exchange (BSE Sensex 30 / ^BSESN) Dalal Street benchmark index telemetry and Canvas chart.',
    architecture:
`• **Dalal Street 30 Benchmark:**
  - Tracks the oldest and most prestigious benchmark index in India, representing 30 well-established and financially sound companies listed on BSE.
• **Official BSE Monogram & Badging:**
  - Rendered with crisp BSE index badging, session timings, and Day / 52-Week range sliders.
• **Intraday Pivot Points:**
  - Computes mathematical pivot, resistance, and support levels for Dalal Street index options and futures analysis.`,
    example: '!sensex'
  },

  niftyit: {
    name: 'niftyit',
    aliases: ['itnifty', 'cnxit'],
    category: 'Finance & Utility',
    clearance: '@everyone (Standard User)',
    syntax: '!niftyit (or /niftyit)',
    purpose: 'Dedicated Nifty IT index telemetry & Indian software exporter price action (^CNXIT).',
    architecture:
`• **Technology Sector Telemetry:**
  - Tracks India\'s top global IT software exporters including TCS, Infosys, Wipro, HCL Tech, and Tech Mahindra.
• **Export Catalyst & Currency Sensitivity:**
  - Ideal for assessing the impact of USD/INR fluctuations and global tech earnings on Indian tech equities.
• **Full Canvas Visual Integration:**
  - Generates high-res Canvas card with sector badges, price trajectory, and pivot points.`,
    example: '!niftyit'
  },

  indiavix: {
    name: 'indiavix',
    aliases: ['vixindia', 'vix'],
    category: 'Finance & Utility',
    clearance: '@everyone (Standard User)',
    syntax: '!indiavix (or /indiavix)',
    purpose: 'Live India VIX volatility and market sentiment fear gauge index (^INDIAVIX).',
    architecture:
`• **Dalal Street Fear & Greed Sentry:**
  - Measures the Indian equity market\'s expectation of volatility over the near term (30 calendar days) based on NIFTY option prices.
• **Volatility Sentiment Classification:**
  - Automatically assesses volatility regimes (Complacent/Low Volatility under 13, Neutral/Normal 13-18, High Volatility/Fear above 18).
• **Pivot Points & Range Sliders:**
  - Full intraday range sliders, 52-week volatility range, and mathematical pivot points.`,
    example: '!indiavix'
  },

  afk: {
    name: 'afk',
    aliases: ['brb'],
    category: 'Community & Engagement',
    clearance: 'Public / Everyone',
    syntax: '!afk [status message]',
    purpose: 'Sets an away-from-keyboard status that notifies anyone who mentions you.',
    architecture: 
`• **Mention Interceptor:** Listens in \`messageCreate\`. If a mentioned user is AFK, posts their message and automatically clears status when the user speaks.`,
    example: '!afk Eating lunch'
  },

  snipe: {
    name: 'snipe',
    aliases: ['s'],
    category: 'Utilities & Integrations',
    clearance: 'Extra Owner',
    syntax: '!snipe [#channel]',
    purpose: 'Retrieves the most recently deleted message in the channel.',
    architecture: 
`• **In-Memory Ring Buffer:** Captures deleted messages from \`messageDelete\` event in an ephemeral memory cache with 15-minute TTL.`,
    example: '!snipe'
  },

  jtc: {
    name: 'jtc',
    aliases: ['jointocreate', 'tempvc'],
    category: 'Voice & Media',
    clearance: 'Extra Owner',
    syntax: '!jtc add @user / !jtc chime on|off / !jtcsetup [tiers|standard]',
    purpose: 'Complete dynamic temporary voice room management and member permissions.',
    architecture: 
`• **Dual-Mode Auto-Scaling Voice Architecture:**
  - Standard single lobby: \`!jtcnormal\` (spawns \`<Name>'s Room\`).
  - Tiered preset suite: \`!jtctiers setup\` (spawns Solo, Duo, Trio, Squad rooms).
  - Voice wiretap in \`voiceStateUpdate.js\` intercepts member joins in sub-1ms and moves them into private rooms.
  - Auto-cleanup: Empty rooms and linked text chats are purged automatically when all members leave.

• **Interactive Control Matrix:**
  - Control panel in voice text chat with 1-click buttons (\`Lock/Unlock\`, \`Ghost/Visible\`, \`Claim Owner\`, \`Room Info\`) and dropdown menus for bitrate, region, user limits, and game status.
  - Persistent \`#voice-controls\` interface channel for the tiered suite.

• **Anti-Nuke Harmonization & Defense Alignment:**
  - Bypasses Anti-Nuke tampering and deletion alerts via \`isJtcInfrastructure\`.
  - Automatic combat silence during active attacks (\`isGuildUnderAttack\`).
  - Anti-flood armor: 3-second lobby join cooldown per member.
  - Atomic quarantine integration: Quarantined accounts denied entry with zero extra API calls.`,
    example: '!jtc add @Friend'
  },

  jtcnormal: {
    name: 'jtcnormal',
    aliases: ['normaljtc', 'jtcsingle', 'singlejtc', 'jtcstandard'],
    category: 'Voice & Media',
    clearance: 'Extra Owner',
    syntax: '!jtcnormal / /jtcnormal [channel] [category] [panel_channel]',
    purpose: 'Deploys a single standard Join to Create voice lobby and category.',
    architecture: 
`• **Minimalist Ephemeral Voice Grid:**
  - Creates the \`Voice Rooms\` category and \`🔊 Join to Create\` voice lobby.
  - Generates \`<Name>'s Room\` when members join and auto-deletes when empty.
  - Stored strictly by ID in database (\`db.setJtcConfig\`) allowing full Discord renaming freedom.
  - Integrated with Anti-Nuke deduplication locks (\`markRestorationQueued\`).
  - To disable and remove: \`!jtcdisable standard\`.`,
    example: '!jtcnormal'
  },

  jtctiers: {
    name: 'jtctiers',
    aliases: ['tieredjtc', 'jtcsuite', 'jtcsetup tiers'],
    category: 'Voice & Media',
    clearance: 'Extra Owner',
    syntax: '!jtctiers [setup|disable|info] / !jtcsetup tiers',
    purpose: 'Deploys the 5-tier Voice Hub generator suite (Solo, Duo, Trio, Squad, Unlimited) with persistent Components V2 Interface channel.',
    architecture: 
`• **5-Tier Preset Voice Suite:**
  - Dedicated Category: \`Athena Voice Hub\`
  - Interface Channel: \`#voice-controls\` (read-only for chat with persistent control deck).
  - 5 Preset Generators:
    • \`👤 Solo [1]\` — Auto-creates private 1-slot voice rooms.
    • \`👥 Duo [2]\` — Auto-creates 2-slot pair gaming rooms.
    • \`🎮 Trio [3]\` — Auto-creates 3-slot tactical fireteam rooms.
    • \`🔊 Squad [4]\` — Auto-creates 4-slot squad gaming rooms.
    • \`🌐 Unlimited [Free]\` — Auto-creates unlimited slots group rooms.
  - Tracked strictly by database ID (\`db.setTieredJtcConfig\`) for Discord renaming immunity.
  - To wipe and remove: \`!jtctiers disable\` or \`!jtcdisable tiers\`.`,
    example: '!jtctiers setup'
  },

  jtcdisable: {
    name: 'jtcdisable',
    aliases: ['jtcoff', 'jtcstop'],
    category: 'Voice & Media',
    clearance: 'Extra Owner',
    syntax: '!jtcdisable [standard|tiers|all] / /jtcdisable [target]',
    purpose: 'Atomically wipes and removes Join to Create configurations, categories, interface channels, and generator channels.',
    architecture: 
`• **Atomic Teardown Engine:**
  - \`!jtcdisable standard\` — Deletes standard lobby, cleans empty category, and clears database records.
  - \`!jtcdisable tiers\` — Deletes all 4 generator channels, interface channel, active temp rooms, and category.
  - \`!jtcdisable all\` — Completely purges both standard and tiered voice suites.
  - Registers Anti-Nuke deduplication locks on all deleted channel IDs to prevent false deletion alarms.`,
    example: '!jtcdisable tiers'
  },

  voicerole: {
    name: 'voicerole',
    aliases: ['vcrole', 'voice-role'],
    category: 'Voice & Community Systems',
    clearance: 'Extra Owner',
    syntax: '!voicerole [@role|ID|Name|disable] / /voicerole [role] [disable]',
    purpose: 'Automatically assigns a designated role to members the instant they connect to ANY voice channel, and strips it when they disconnect.',
    architecture: 
`• **Universal Scope & Permissive Matrix:**
  - Enforces automatic role grant and revocation for **ALL** entities: **Server Owner**, **Bot Owner**, **Extra Owners**, **Standard Members**, and **Integration Bots** (music bots, utility bots, etc.).
  - Hierarchy Safety: Requires bot's highest role to be positioned strictly above the target voice role with Manage Roles permissions.
  - Safe Exception Containment: Wrapped in non-blocking API catches to eliminate gateway disruption if Discord hierarchy restrictions apply.

• **Gateway Event Wiretap (\`src/events/voiceStateUpdate.js\`):**
  - Real-time sub-millisecond voice connection and disconnection interceptor.
  - Grants role upon connecting (\`isInVc && !hasRole\`).
  - Strips role upon leaving voice channels (\`!isInVc && hasRole\`).
  - Channel hopping immunity: Switching between channels does not trigger redundant remove/add API cycles.

• **Live State Synchronization (\`syncVoiceRoles\`):**
  - **On Role Enable/Switch:** Immediately iterates over all active voice states across the server and grants the role to everyone currently in VC without requiring them to leave and rejoin.
  - **On Role Switch:** Strips the previous role from active holders and binds the new role.
  - **On Disable:** Instantly revokes the voice role from all current holders guild-wide.
  - **Inactive Cleanup:** Automatically strips the voice role from members who hold it while not connected to any voice channel.

• **Cold-Start Resilience (\`src/events/ready.js\`):**
  - Runs automated startup voice role sync across all indexed servers upon bot boot or gateway resume.

• **Interactive Control Matrix & Database Compliance:**
  - Running \`!voicerole\` without arguments opens an interactive Components V2 panel with live status, Role Select Menu, and one-click Disable/Close controls.
  - Stored strictly by role snowflake ID in SQLite database (\`guildConfig.voiceRoleId\`).`,
    example: '!voicerole @Active Voice'
  },

  auth: {
    name: 'auth',
    aliases: ['tiers', 'setauth'],
    category: 'Security & Access Control',
    clearance: 'Server Owner / Extra Owner',
    syntax: '!auth [admin|mod|staff] @role',
    purpose: 'Binds Discord roles to Athena Prime authorization tiers (Admin, Mod, Staff) in SQLite database.',
    architecture: 
`• **Database ID Binding:** Saves role IDs into \`auth_tiers\` table. Role name spoofing is completely ineffective.`,
    example: '!auth admin @Administrators'
  },

  tier: {
    name: 'tier',
    aliases: ['perms', 'myperms'],
    category: 'Security & Access Control',
    clearance: 'Public / Everyone',
    syntax: '!tier [@user]',
    purpose: 'Displays a user\'s current authorization tier, permission matrix, and access clearance.',
    architecture: 
`• **Real-Time Permission Evaluator:** Computes member bitfields against guild database tiers and renders a Components V2 card.`,
    example: '!tier'
  },

  modmode: {
    name: 'modmode',
    aliases: ['maintenancemode'],
    category: 'Security & Access Control',
    clearance: 'Server Owner Only',
    syntax: '!modmode on|off',
    purpose: 'Temporarily pauses Anti-Nuke channel/role restoration during authorized server maintenance.',
    architecture: 
`• **State Lockout:** Pauses instant auto-restore for the Server Owner while maintaining audit trail logging.`,
    example: '!modmode on'
  },

  learn: {
    name: 'learn',
    aliases: ['lambda', 'ai', 'heuristics', 'behavioral', 'lambdalearn', 'selflearn', 'autolearn'],
    category: 'Security & Access Control',
    clearance: 'Extra Owner',
    syntax: '!learn [status|on|off|flaws|fix|analyze|baseline|signatures|clear] (or !lambda, /learn, /lambda)',
    purpose: 'Autonomous Self-Learning, Lambda AI Threat Autopsy & Defense Flaw Diagnostics engine.',
    architecture: 
`• **Interactive Components V2 Dashboard (\`!learn\` / \`!lambda\` / \`!learn status\`):**
  - **Live Telemetry Status:** <a:uptime:1552608831060844575> \`Active (Autonomous Self-Learning Engaged)\` vs <:off:1533844858983157851> \`Inactive / Standby\`.
  - **Metrics Tracked:** Total Threat Signatures Captured, Rogue Bot Threats Profiled, Identified Defense Flaws & Failures, Baseline Actions, and Lambda AI Pipeline Status.
  - **Interactive 1-Click Buttons:** \`[Engage/Disengage Learning]\`, \`[Run Baseline Scan]\`, \`[Signatures]\`, \`[Flaws & Fixes]\`, \`[Run Security Fix Audit]\`, \`[Lambda AI Autopsy]\`, and \`[Clear History]\`.
• **Autonomous Antinuke Defense Flaw Diagnosis:**
  - When an antinuke countermeasure fails or encounters execution friction, Athena autonomously diagnoses the exact architectural bottleneck:
    - **Role Hierarchy Inversion:** Attacking bot holds a role equal to or higher than Athena (Discord Error 50013). Athena diagnoses the position gap and gives step-by-step role re-ordering instructions.
    - **Missing Core Permissions:** Detects if Athena lacks Administrator, Ban Members, Manage Roles, Manage Channels, or View Audit Log.
    - **Server Owner Crown Immunity:** Identifies if actions were executed via owner credentials, providing credential rotation and session termination procedures.
• **Lambda AI Neural Forensic Autopsy:**
  - Powered by Google Gemini 3.8 Flash Neural Pipeline to dissect rogue bot motives, velocity spikes, and structural remedies.
• **Full Subcommand Suite (Prefix & Slash Supported):**
  - \`!learn on\` / \`!learn off\` (or \`!lambda on / off\`): Toggles continuous autonomous self-learning.
  - \`!learn flaws\` (or \`!lambda flaws\`): Displays recorded defense failures, exact root causes, and remedies.
  - \`!learn fix\` (or \`!lambda fix\`): Live server hierarchy audit with step-by-step flaw remedies.
  - \`!learn analyze [id]\` (or \`!lambda analyze\`): Synthesizes a Neural AI forensic autopsy on an incident.
  - \`!learn baseline\`: Real-time audit scan of staff, roles & webhooks.
  - \`!learn signatures\`: Displays recent threat signatures and velocity anomaly patterns.
  - \`!learn clear\`: Resets recorded signature registry for the guild.
• **Persistent SQLite Signature & Baseline Engine (\`src/database.js\`):**
  - Powered by \`getNukeSignatures()\`, \`addNukeSignature()\`, \`updateNukeSignature()\`, \`getNukeFlaws()\`, \`clearNukeFlaws()\`, and \`getLearnBaseline()\`.`,
    example: '!learn flaws'
  },

  np: {
    name: 'np',
    aliases: ['noprefix'],
    category: 'Security & Access Control',
    clearance: 'Bot Owner Only',
    syntax: '!np [add|remove|list] @user',
    purpose: 'Global No-Prefix management dashboard for trusted members across all Athena Prime guilds.',
    architecture: 
`• **Global SQLite Table:** Stores user IDs with no-prefix privileges, evaluated at the root of \`messageCreate\`.`,
    example: '!np list'
  },

  autonick: {
    name: 'autonick',
    aliases: ['hoistcleaner'],
    category: 'Security & Access Control',
    clearance: 'Extra Owner / Server Owner',
    syntax: '!autonick [on|off|symbol]',
    purpose: 'Enforces anti-hoisting character filtering on member nicknames to prevent sorting exploits.',
    architecture: 
`• **Nickname Normalizer:** Intercepts \`guildMemberUpdate\` and \`guildMemberAdd\`, resetting special unicode symbols (!, ?, ., etc.) from nickname heads.`,
    example: '!autonick on'
  },

  dm: {
    name: 'dm',
    aliases: ['dms', 'toggledm', 'dmnotifs', 'tagnotif', 'pingdm'],
    category: 'Security & Server Settings',
    clearance: 'Extra Owner / Server Owner',
    syntax: '!dm [on|off|status]',
    purpose: 'Toggles automated Athena direct message notifications sent when members are tagged or mentioned in chat channels.',
    architecture: 
`• **Mention DM Interceptor:** Controls the \`messageCreate\` mention dispatch pipeline. Turning off disables all Athena mention/ping DM alerts across the server while keeping official moderation notices (warns, timeouts, bans) completely active.
• **Individual User Unblock:** Members who clicked \`Block Server Messages\` in their DM can unblock anytime via the \`Unblock Server Messages\` button or \`!pingalerts\` / \`!unblockpings\`.`,
    example: '!dm off'
  },

  pingalerts: {
    name: 'pingalerts',
    aliases: ['unblockpings', 'unblockping', 'unblockdm', 'dmunblock', 'pingblocks', 'mutedservers', 'mypings'],
    category: 'Utility & Notifications',
    clearance: '@everyone (Standard User · Works in DMs & Servers)',
    syntax: '!pingalerts [unblock <serverId|all> | block <serverId>] (or !unblockpings [serverId|all])',
    purpose: 'Lets any member view all servers where they muted Athena mention DM notifications and unblock them via 1-click dropdown, Unblock All button, or command.',
    architecture:
`• **1-Click DM Toggle Card:** Clicking \`Block Server Messages\` on any Athena Notification DM updates the card with clear unblock instructions and an instant \`Unblock Server Messages\` button (\`ping_unblock_<guildId>\`).
• **DM & Server Access:** Works directly inside DMs with Athena as well as any server channel via \`!pingalerts\`, \`!unblockpings [serverId|all]\`, or \`/pingalerts\`.`,
    example: '!unblockpings all'
  },

  botwhitelist: {
    name: 'botwhitelist',
    aliases: ['trustedbots', 'bw', 'botwl', 'botunwhitelist', 'unbotwhitelist'],
    category: 'Security & Access Control',
    clearance: 'Server Owner Only',
    syntax: '!botwhitelist [add|remove|list] <botId> / !botunwhitelist <botId>',
    purpose: 'Authorizes trusted external bots and grants them 100% full immunity across all Anti-Nuke protections.',
    architecture: 
`• **Strict Server Owner & Bot Owner Exclusive Bot Addition:**
  - In Athena, only the **Server Owner** (or **Bot Owner**) can add bots inside the server.
  - Extra Owners are whitelisted and immune to other Anti-Nuke modules, **EXCEPT Bot Addition (\`antiBotAdd\`)** — if an Extra Owner or non-owner admin invites an unwhitelisted bot, Athena intercepts the addition within milliseconds, bans the rogue bot, and condemns/bans the unauthorized inviter.

• **100% Full Anti-Nuke Immunity:**
  - Adding a bot via \`!botwhitelist add <botId>\` grants that bot 100% complete immunity to all Anti-Nuke modules.
  - Whitelisted bots can create/delete channels, modify roles, kick, ban, and manage webhooks without triggering Athena's firewall or rollback actions.

• **Instant Revocation (\`!botwhitelist remove\` / \`!botunwhitelist\`):**
  - Atomically purges the bot from the whitelist in SQLite storage.
  - Immediately restores full Anti-Nuke monitoring and firewall enforcement over that bot.`,
    example: '!botwhitelist add 123456789012345678'
  },

  extraowner: {
    name: 'extraowner',
    aliases: ['eo', 'addextraowner'],
    category: 'Security & Access Control',
    clearance: 'Server Owner & Bot Owner',
    syntax: '!extraowner [add|remove|list] [@user]',
    purpose: 'Grants trusted co-owners full Anti-Nuke, AutoMod, Honeypot, Moderation, and RaidMode immunity inside the server, except Bot Addition (antiBotAdd).',
    architecture: 
`• **Comprehensive Immunity Except BotAdd:**
  - Extra Owners are auto-whitelisted across all Anti-Nuke, AutoMod, Dangerous Role, Wiretap, RaidMode, and Moderation defenses.
  - **Strict Bot Addition Lock (\`antiBotAdd\`):** Only the **Server Owner** or **Bot Owner** can authorize/add external bots. Extra Owners are NOT immune to \`antiBotAdd\` and will be condemned and banned if they invite an unwhitelisted bot.
• **Strict Command Boundary:** Grants Extra-Owner server admin privileges, but NEVER unlocks Server-Owner-only commands (\`!emergency\`, \`!panic\`, \`!botwhitelist\`) or Bot-Owner-only commands (\`!enuke\`, \`!eval\`, \`!db\`, \`!np\`).`,
    example: '!extraowner add @TrustedAdmin'
  },

  spampermit: {
    name: 'spampermit',
    aliases: ['spambypass'],
    category: 'Security & Access Control',
    clearance: 'Extra Owner / Server Owner',
    syntax: '!spampermit <@user/id>',
    purpose: 'Grants webhook and spam protection bypass clearance for trusted bots or webhook executors.',
    architecture: 
`• **Bypass Memory Cache:** Evaluates message and webhook authors against bypass list to prevent false-positive spam mutes.`,
    example: '!spampermit @WebhookBot'
  },

  vcdrag: {
    name: 'vcdrag',
    aliases: ['loopdrag', 'vcloop'],
    category: 'Voice Grid Control & Security',
    clearance: 'Extra Owner / Server Owner',
    syntax: '!vcdrag <@user|id> [interval_seconds] / !vcdrag list / !vcdrag stop <@user|id>',
    purpose: 'Enforces an automated drag loop on a target member across voice channels, or displays/stops active VC & Server Tag drag sessions.',
    architecture: 
`• **Voice Channel Enumeration:** Queries cached guild voice channels (\`ChannelType.GuildVoice\`) excluding Home VC, Quarantine VC, JTC generator lobbies, and Stats channels.
• **Live Active Sessions (\`!vcdrag list\` / \`!vcdraglist\`):** Displays all active Manual VC Drag and Auto Server Tag Drag sessions, live VC/standby status, interval, and duration.
• **Threaded Interval Loop:** Holds interval reference in memory (\`activeDrags\` map) and persists across restarts until terminated by \`!vcdrag stop\` / \`!vcdragstop\`.
• **Immunity Enforcement:** Bot Owner and Extra Owners are protected (plus \`!moveprotect\` targets).`,
    example: '!vcdrag list'
  },

  vcdraglist: {
    name: 'vcdraglist',
    aliases: ['draglist', 'vcdragusers', 'activedrags', 'dragactive', 'vcdragsessions'],
    category: 'Voice Grid Control & Security',
    clearance: 'Extra Owner / Server Owner',
    syntax: '!vcdraglist (or !vcdrag list)',
    purpose: 'Lists all currently active manual VC drag and Server Tag auto-drag sessions with live VC or standby status.',
    architecture: 
`• **Session Telemetry:** Reads the in-memory \`activeDrags\` map scoped to the guild, separating Manual VC Drags from Server Tag Drags and showing running time and interval.`,
    example: '!vcdraglist'
  },

  vcdragstop: {
    name: 'vcdragstop',
    aliases: ['dragstop', 'stopdrag'],
    category: 'Voice Grid Control & Security',
    clearance: 'Extra Owner / Server Owner',
    syntax: '!vcdragstop <@user|id>',
    purpose: 'Immediately halts an active voice channel drag loop for the specified member (and pauses auto tag-drag if rules are active).',
    architecture: 
`• **Timer Cancellation:** Clears the active \`setInterval\` timer associated with \`\${guildId}:\${userId}\`.
• **Memory Garbage Collection:** Deletes the session key from \`activeDrags\` map and DB persistence.`,
    example: '!vcdragstop @user'
  },

  tagdrag: {
    name: 'tagdrag',
    aliases: ['tdrag', 'servertagdrag', 'dragtag', 'vcdragtag', 'tagvcdrag', 'autotagdrag', 'tagloop', 'clandrag', 'dragbytag', 'vctagdrag', 'stdrag', 'tagvc', 'servertag', 'stagdrag'],
    category: 'Voice Grid Control & Security',
    clearance: 'Extra Owner / Server Owner',
    syntax: '!tagdrag [add @user|tag|serverId|invite] [sec] / !tagdrag list|toggle|remove|clear|stop|resume',
    purpose: 'Automatically drags any VC member wearing a watched Discord Server Tag at 0ms velocity until they remove/change their tag or an Extra Owner pauses it.',
    architecture:
`• **Immediate Live Sweep + 0ms Gateway Triggers:**
  - When adding, enabling, or resuming a rule, \`sweepVoiceMembersForTagDrag()\` scans all Voice/Stage channels (with live \`primaryGuild\` refresh) and starts dragging matches already in VC immediately—even before they rejoin.
  - Also fires in 0ms on future VC joins/hops (\`voiceStateUpdate\`) and live Server Tag changes (\`userUpdate\`). Zero 30–60s waiting.
• **Target Resolution Modes:**
  - Accepts \`@user\` (reads active Server Tag), 1–4 character tag text, \`discord.gg/invite\`, or Discord Server ID (\`database.js\` rule persistence).
• **Auto-Stop + Extra Owner Override:**
  - Terminates automatically when the member drops/switches their tag.
  - Manual \`!tagdragstop <@user|all>\` (\`!tdragstop\`, \`!stoptagdrag\`, \`!pausetagdrag\`, \`!tagstop\`) pauses the user across VC rejoins until \`!tagdragresume <@user|all>\` (\`!tdragresume\`, \`!resumetagdrag\`, \`!unpausetagdrag\`, \`!tagresume\`).
• **Strict Immunity:** Extra Owners, Server Owner, Bot Owner, and \`!moveprotect\` users cannot be dragged.`,
    example: '!tagdrag @user'
  },

  tagdragstop: {
    name: 'tagdragstop',
    aliases: ['tdragstop', 'stoptagdrag', 'pausetagdrag', 'tagstop'],
    category: 'Voice Grid Control & Security',
    clearance: 'Extra Owner / Server Owner',
    syntax: '!tagdragstop <@user|userId|all>',
    purpose: 'Stops an active Server Tag VC drag loop and pauses that member so rejoining VC will not restart dragging until resumed by an Extra Owner.',
    architecture:
`• **Persistent Extra Owner Override:** Stores \`pausedUsers[userId]\` in \`tagVcDrags\` (\`database.js\`) and clears any live timer in \`activeDrags\`.
• **All Related Commands:** Works alongside \`!tagdrag stop @user\`, \`!vcdragstop @user\`, and resumes via \`!tagdragresume\` (\`!tdragresume\`, \`!resumetagdrag\`, \`!unpausetagdrag\`, \`!tagresume\`).`,
    example: '!tagdragstop @user'
  },

  tagdragresume: {
    name: 'tagdragresume',
    aliases: ['tdragresume', 'resumetagdrag', 'unpausetagdrag', 'tagresume'],
    category: 'Voice Grid Control & Security',
    clearance: 'Extra Owner / Server Owner',
    syntax: '!tagdragresume <@user|userId|all>',
    purpose: 'Clears the manual Extra Owner pause override and immediately resumes Server Tag VC dragging if the member is currently in VC wearing a watched Server Tag.',
    architecture:
`• **Instant Sweep & Reactivation:** Removes user(s) from \`pausedUsers\` and runs \`evaluateTagDragForMember\` (with \`forceRefresh: true\`) at 0ms.
• **All Related TagDrag Aliases:** \`!tagdrag\`, \`!tdrag\`, \`!servertagdrag\`, \`!dragtag\`, \`!vcdragtag\`, \`!tagvcdrag\`, \`!autotagdrag\`, \`!tagloop\`, \`!clandrag\`, \`!dragbytag\`, \`!vctagdrag\`, \`!stdrag\`, \`!tagvc\`, \`!servertag\`, \`!stagdrag\`.`,
    example: '!tagdragresume @user'
  },

  massmove: {
    name: 'massmove',
    aliases: ['vcmove', 'moveall'],
    category: 'Voice Grid Control & Security',
    clearance: 'Extra Owner / Server Owner',
    syntax: '!massmove <destinationVC> [sourceVC]',
    purpose: 'Atomically transfers all connected members from one voice channel into a destination voice channel.',
    architecture: 
`• **Voice State Resolution:** Collects all occupants of \`sourceVC\` (or caller's active voice channel if omitted).
• **Throttled Batch Pipeline:** Dispatches \`member.voice.setChannel(destVc.id)\` sequentially with a 150ms buffer to respect Discord voice rate-limiting.
• **Caller Immunity:** Does not relocate the executing owner unless explicitly configured.`,
    example: '!massmove #StageChannel #WaitingRoom'
  },

  massdc: {
    name: 'massdc',
    aliases: ['vcdc', 'massdisconnect', 'dcall'],
    category: 'Voice Grid Control & Security',
    clearance: 'Extra Owner / Server Owner',
    syntax: '!massdc [voiceChannel]',
    purpose: 'Forcibly disconnects all members from a voice channel in a single batched sweep.',
    architecture: 
`• **Voice State Severing:** Calls \`PATCH /guilds/{id}/members/{user}\` setting \`channel_id: null\` on each target member.
• **Owner & Staff Immunity:** Automatically ignores the Server Owner, Bot Owner, and Extra Owners during the sweep.
• **Raid Neutralization:** Instantly clears compromised, raided, or audio-spammed voice channels.`,
    example: '!massdc #GeneralVC'
  },

  muteall: {
    name: 'muteall',
    aliases: ['vcmuteall', 'servermuteall'],
    category: 'Voice Grid Control & Security',
    clearance: 'Extra Owner / Server Owner',
    syntax: '!muteall [voiceChannel]',
    purpose: 'Server-mutes every member in the active voice channel simultaneously.',
    architecture: 
`• **Bulk Voice Patching:** Dispatches \`member.voice.setMute(true)\` across all channel occupants via direct API calls.
• **Security Audit Stamping:** Dispatches forensic event record to the security log channel detailing affected member count and executor tier.`,
    example: '!muteall'
  },

  unmuteall: {
    name: 'unmuteall',
    aliases: ['vcunmuteall', 'serverunmuteall'],
    category: 'Voice Grid Control & Security',
    clearance: 'Extra Owner / Server Owner',
    syntax: '!unmuteall [voiceChannel]',
    purpose: 'Lifts server-mute on all members in the voice channel.',
    architecture: 
`• **Voice State Restoration:** Iterates through members holding \`serverMute: true\` and calls \`member.voice.setMute(false)\`.`,
    example: '!unmuteall'
  },

  deafenall: {
    name: 'deafenall',
    aliases: ['vcdeafenall', 'serverdeafenall'],
    category: 'Voice Grid Control & Security',
    clearance: 'Extra Owner / Server Owner',
    syntax: '!deafenall [voiceChannel]',
    purpose: 'Server-deafens all occupants in the active voice channel to prevent audio interception during sensitive announcements.',
    architecture: 
`• **Bulk Deafen Dispatch:** Dispatches \`member.voice.setDeaf(true)\` on each occupant across the voice channel.`,
    example: '!deafenall'
  },

  undeafenall: {
    name: 'undeafenall',
    aliases: ['vcundeafenall', 'serverundeafenall'],
    category: 'Voice Grid Control & Security',
    clearance: 'Extra Owner / Server Owner',
    syntax: '!undeafenall [voiceChannel]',
    purpose: 'Restores normal audio reception for all members in the voice channel.',
    architecture: 
`• **Voice State Restoration:** Clears \`serverDeaf\` attribute on all members in the target VC.`,
    example: '!undeafenall'
  },

  vcprotect: {
    name: 'vcprotect',
    aliases: ['lockvc', 'protectvc'],
    category: 'Voice Grid Control & Security',
    clearance: 'Extra Owner',
    syntax: '!vcprotect <#vc|ID>',
    purpose: 'Enforces anti-drag and anti-disconnect protection on sensitive voice channels.',
    architecture: 
`• **Voice State Wiretap:** Monitors \`voiceStateUpdate\` packets; if an unauthorized moderator disconnects or drags protected occupants, Athena immediately reverts the action and disciplines the offender.`,
    example: '!vcprotect #ExecutiveRoom'
  },

  cammode: {
    name: 'cammode',
    aliases: ['camvc', 'camgate', 'vccam', 'forcecam'],
    category: 'Voice Grid Control & Security',
    clearance: 'Server Owner & Bot Owner ONLY',
    syntax: '!cammode [on|off|all|status] [#vc]',
    purpose: 'Requires non-exempt VC members to join and stay undeafened + mic unmuted, and enable their camera within 3 seconds, or be automatically disconnected.',
    architecture:
`• **Real-Time VoiceState Enforcement:** Evaluates every join, mute, deafen, and video transition on configured \`camModeVcIds\` in \`database.js\`.
• **3-Second Strict Grace Timer:** Audio violations (self/server mute or deafen) disconnect immediately; missing \`selfVideo\` triggers a non-resetting 3,000ms timer before forced disconnect.
• **Owner-Only Immunity:** Exempts only Server Owner (\`guild.ownerId\`), Bot Owner (\`isBotOwnerSync\`), and bots; Extra Owners, Admins, and Mods are strictly enforced.`,
    example: '!cammode on #CameraVC'
  },

  voicesuppress: {
    name: 'voicesuppress',
    aliases: [
      'suppress', 'vcsuppress', 'suppressvc', 'suppressvoice',
      'voicesuppression', 'vsuppression', 'suppression', 'vs',
      'voicemute', 'mutevoice', 'quietvc', 'vcquiet',
      'silencemic', 'shh', 'gag', 'reducevoice', 'voicelimit',
      'unsuppress', 'unvoicesuppress', 'unvcsuppress', 'unsuppressvc', 'unvs',
      'releasesuppress', 'releasevoice', 'unmutevoice', 'unquietvc',
      'unsilencemic', 'unshh', 'ungag'
    ],
    category: 'Voice Grid Control & Security',
    clearance: 'Extra Owner (Bot Owner / Server Owner / Extra Owners)',
    syntax: '!voicesuppress / !suppress [@user1 @user2] / !suppress deafen @user / !unsuppress @user / /voicesuppress',
    purpose: 'Multi-user voice suppression matrix supporting 1-25 user dropdown selection to persistently enforce Stage Suppress in Stage Channels and Server Mute (+ optional Deafen) in Voice Channels.',
    architecture:
`• **Multi-User UserSelectMenu (1–25 Targets):** Interactive Components V2 panel (\`vs_select_users\`) lets moderators pick up to 25 users simultaneously and apply **Suppress Voice**, **Suppress + Deafen**, **Release / Unsuppress**, or **Disconnect VC**.
• **Stage & VC Adaptive Enforcement:** Uses Discord \`setSuppressed(true)\` inside Stage Channels and persistent \`setMute(true)\` (+ optional \`setDeaf(true)\`) inside regular Voice Channels, re-applying at 0ms across channel joins, hops, and unauthorized unmutes via \`voiceStateUpdate.js\`.
• **Hierarchy & Persistence:** Stored in \`suppressedVoiceUsers\` inside \`database.js\` with synchronous disk flush + MongoDB sync and boot-time sweep on \`ready.js\`, while protecting Bot Owner, Server Owner, Extra Owners, and \`vcprotect\` members against non-Root targeting.`,
    example: '!suppress @user1 @user2'
  },

  setup: {
    name: 'setup',
    aliases: ['setlogs', 'setquarantine', 'configsetup'],
    category: 'Server Administration',
    clearance: 'Extra Owner',
    syntax: '!setup [logs|role|vc] <#channel|@role|ID>',
    purpose: 'Binds and configures core server resources (Security Logs Channel, Quarantine Role, Quarantine Voice) strictly by Discord Snowflake IDs.',
    architecture: 
`• **Database ID Binding:** Extracts snowflake IDs from mentions or raw digits and queries guild cache/API. Writes \`securityLogChannelId\`, \`logChannel\`, \`quarantineRoleId\`, and \`quarantineVcId\` to SQLite.
• **Zero Name Fallback:** Eliminates display name spoofing; all Athena modules detect bound entities exclusively by ID.`,
    example: '!setup logs #security-logs'
  },

  restore: {
    name: 'restore',
    aliases: ['loadbackup', 'applysnapshot'],
    category: 'Server Administration',
    clearance: 'Server Owner / Extra Owner',
    syntax: '!restore <backupId>',
    purpose: 'Restores server structure, roles, permissions, and channel layouts from an encrypted cloud backup snapshot.',
    architecture: 
`• **Snapshot Deserialization:** Reads encrypted snapshot JSON from private cloud storage channel.
• **Hierarchical Reconstruction:** Recreates roles in original hierarchy order with exact permission bitfields, then rebuilds categories, channels, and permission overwrites.`,
    example: '!restore backup_123456'
  }
};

/**
 * Dynamically builds a detailed command structure for any command registered in Athena Prime's commandMap.
 */
export function buildDynamicCommandDetails(cmd, prefix = '!') {
  if (!cmd) return null;

  let permsText = "Public (Everyone)";
  if (['emergency', 'endemergency', 'panic', 'cammode', 'camvc', 'camgate', 'vccam', 'forcecam'].includes(cmd.name)) {
    permsText = "Server Owner & Bot Owner ONLY";
  } else if (['extraowner', 'eo', 'reset', 'serverreset', 'setguildavatar', 'setguildbanner'].includes(cmd.name)) {
    permsText = "Server Owner & Bot Owner";
  } else if (['db', 'database', 'botdb', 'dbbackup', 'dbrestore', 'dbexport', 'cloudbackup', 'cloudsync', 'dblist', 'eval', 'exec', 'blacklist', 'botblacklist', 'globalblacklist', 'noprefix', 'bcmds', 'bservers', 'remoteadmin', 'globalcontrols', 'enuke', 'emergencynuke', 'fck', 'spam', 'botnick', 'botvoice', 'botgrowth'].includes(cmd.name)) {
    permsText = "Bot Owner ONLY (NEVER Server Owner or Extra Owner)";
  } else if (['help', 'explain', 'docs', 'architecture', 'ping', 'uptime', 'botinfo', 'si', 'serverinfo', 'ui', 'userinfo', 'whois', 'avatar', 'av', 'banner', 'mc', 'membercount', 'stats', 'botstats', 'hud', 'dashboard', 'date', 'afk', 'calc', 'poll', 'quote', 'quotemaker', 'weather', 'image', 'pic', 'ship', 'chatlb', 'voicelb', 'invitelb', 'top', 'profile', 'rank', 'leaderboard', 'bump', 'rate', 'rateleaderboard', 'chess', 'chessgame', 'counting', 'countlb', 'minigames', 'blackjack', 'roulette', 'trivia', 'gamestats', 'balance', 'daily', 'pay', 'coinflip', 'suggest', 'stock', 'stockai', 'movers', 'crypto', 'stocknews', 'symbols', 'nifty', 'banknifty', 'sensex', 'niftyit', 'indiavix', 'play', 'pause', 'resume', 'skip', 'stop', 'queue', 'nowplaying', 'volume', 'disconnect', 'liked', 'like', 'dislike', 'tts', 'autotts', 'theatermode'].includes(cmd.name)) {
    permsText = "Public (Everyone)";
  } else {
    permsText = "Extra Owner (or Server Owner)";
  }

  const category = cmd.category ? cmd.category.charAt(0).toUpperCase() + cmd.category.slice(1) : "General";
  const aliases = Array.isArray(cmd.aliases) ? cmd.aliases : [];
  const syntax = `${prefix}${cmd.name}${cmd.options && cmd.options.length > 0 ? ' ' + cmd.options.map(o => o.required ? `<${o.name}>` : `[${o.name}]`).join(' ') : ''}`;

  return {
    name: cmd.name,
    aliases: aliases,
    category: category,
    clearance: permsText,
    syntax: syntax,
    purpose: cmd.description || `Executes the ${cmd.name} system function within the ${category} module.`,
    architecture: 
`• **Gateway & REST Interaction:** Validates executor clearance, evaluates caller and bot hierarchy positions, and dispatches authenticated Discord API requests.
• **State & Database Synchronization:** Queries guild configuration and commits real-time telemetry to the server database.
• **Security & Hierarchy Mitigations:** Enforces role hierarchy protection, bot immunity checks, and rate-limited execution pipelines.`,
    example: `${prefix}${cmd.name}`
  };
}

/**
 * Builds a friendly "Not Found" container that shows the failure notice and the topic directory.
 */
export function buildNotFoundContainer(query, prefix = '!') {
  const dir = buildTopicsDirectoryContainer(prefix);
  dir.components.unshift(
    { type: 10, content: `-! <:cross_red:1533860128015519895> **Command or Architecture Topic Not Found:** \`${query}\`\n-# Browse the available architecture deep dives below or inspect specific commands using \`${prefix}explain <command>\`.` },
    { type: 14, divider: true }
  );
  return dir;
}

/**
 * Formats architecture explanation markdown so all bullets, steps, and highlights
 * render in grey bold underlined format (-# ${BULLET_EMOJI} **__Keyword:__** ...) in Discord.
 */
export function formatExplainerMarkdown(content) {
  if (!content) return '';
  const lines = content.split('\n');
  const formatted = [];
  let inCode = false;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (trimmed.startsWith('```')) {
      inCode = !inCode;
      formatted.push(rawLine);
      continue;
    }
    if (inCode) {
      formatted.push(rawLine);
      continue;
    }
    if (!trimmed) {
      formatted.push('');
      continue;
    }

    // Keep top-level markdown headers #, ##, ### as primary headings
    if (/^#{1,3}\s+/.test(trimmed)) {
      formatted.push(trimmed);
      continue;
    }

    // If line already starts with -# or > -#
    if (/^(?:>\s*)?-#/.test(trimmed)) {
      formatted.push(
        trimmed
          .replace(/__\*\*([^*_]+)\*\*__/g, '**__$1__**')
          .replace(/\*\*(?!__)(.*?)(?<!__)\*\*/g, '**__$1__**')
      );
      continue;
    }

    // Bullet point: • **Title**: or • **Title:** or - text
    if (/^(?:[-•]|\*(?!\*))\s+/.test(trimmed)) {
      let cleanBullet = trimmed.replace(/^(?:[-•]|\*(?!\*))\s+/, '');
      cleanBullet = cleanBullet
        .replace(/__\*\*([^*_]+)\*\*__/g, '**__$1__**')
        .replace(/\*\*(?!__)(.*?)(?<!__)\*\*/g, '**__$1__**');
      formatted.push(`-# ${BULLET_EMOJI} ${cleanBullet}`);
      continue;
    }

    // Numbered list: 1. , 2.
    const numMatch = trimmed.match(/^(\d+[\.\)])\s+(.+)$/);
    if (numMatch) {
      let numText = numMatch[2]
        .replace(/__\*\*([^*_]+)\*\*__/g, '**__$1__**')
        .replace(/\*\*(?!__)(.*?)(?<!__)\*\*/g, '**__$1__**');
      formatted.push(`-# **__${numMatch[1]}__** ${numText}`);
      continue;
    }

    // Blockquote
    if (trimmed.startsWith('>')) {
      let body = trimmed.replace(/^>\s*/, '');
      body = body
        .replace(/__\*\*([^*_]+)\*\*__/g, '**__$1__**')
        .replace(/\*\*(?!__)(.*?)(?<!__)\*\*/g, '**__$1__**');
      formatted.push(`> -# ${body}`);
      continue;
    }

    // Standard body text with bold highlights
    let body = trimmed
      .replace(/__\*\*([^*_]+)\*\*__/g, '**__$1__**')
      .replace(/\*\*(?!__)(.*?)(?<!__)\*\*/g, '**__$1__**');
    formatted.push(`-# ${body}`);
  }

  return formatted.join('\n');
}

/**
 * Build a structured Components V2 container for an Architecture Topic or Command deep dive.
 */
export function buildExplainContainer(topicOrCmd, pageIndex = 0, prefix = '!', commandMap = null) {
  const q = String(topicOrCmd || '').toLowerCase().trim();

  // 1. Check if it matches an Architecture Topic
  let matchedTopic = null;
  for (const key of Object.keys(ARCHITECTURE_TOPICS)) {
    const t = ARCHITECTURE_TOPICS[key];
    if (t.id === q || t.aliases.includes(q)) {
      matchedTopic = t;
      break;
    }
  }

  if (matchedTopic) {
    const totalPages = matchedTopic.pages.length;
    const safeIndex = Math.max(0, Math.min(pageIndex, totalPages - 1));
    const currentPage = matchedTopic.pages[safeIndex];

    const rawComponents = [];

    // Header
    rawComponents.push({
      type: 10,
      content: `# ${NINJA_BULLET} ${matchedTopic.title} ${NINJA_BULLET_RTL}\n> -# **__Topic Overview:__** ${matchedTopic.description}\n> -# **__Section [${safeIndex + 1}/${totalPages}]:__** **__${currentPage.pageTitle}__**`
    });
    rawComponents.push({ type: 14, divider: true });

    // Page Content
    rawComponents.push({
      type: 10,
      content: formatExplainerMarkdown(currentPage.content)
    });
    rawComponents.push({ type: 14, divider: true });

    // Navigation Buttons (Row 1)
    const navButtons = [];
    if (safeIndex > 0) {
      navButtons.push({
        type: 2,
        custom_id: `arch_page_${matchedTopic.id}_${safeIndex - 1}`,
        label: 'Previous Section',
        style: 2,
        emoji: { id: NAV_EMOJI_IDS.PREV }
      });
    }
    if (safeIndex < totalPages - 1) {
      navButtons.push({
        type: 2,
        custom_id: `arch_page_${matchedTopic.id}_${safeIndex + 1}`,
        label: 'Next Section',
        style: 2,
        emoji: { id: NAV_EMOJI_IDS.NEXT }
      });
    }
    navButtons.push({
      type: 2,
      custom_id: 'arch_home',
      label: 'Topic Directory',
      style: 2,
      emoji: { id: NAV_EMOJI_IDS.HOME }
    });
    navButtons.push({
      type: 2,
      custom_id: 'arch_close',
      label: 'Close',
      style: 2,
      emoji: { id: NAV_EMOJI_IDS.DELETE }
    });

    rawComponents.push({
      type: 1,
      components: navButtons
    });

    rawComponents.push({ type: 14, divider: true });
    rawComponents.push({
      type: 10,
      content: '-# **Athena Prime Deep-Dive Architecture Matrix · Unbypassable Security**'
    });

    return {
      type: 17,
      components: rawComponents
    };
  }

  // 2. Check if it matches a Detailed Command
  let matchedCmd = null;
  for (const key of Object.keys(DETAILED_COMMANDS)) {
    const c = DETAILED_COMMANDS[key];
    if (c.name === q || c.aliases.includes(q)) {
      matchedCmd = c;
      break;
    }
  }

  // 2.5. Dynamic Fallback: Check registered commands in commandMap
  if (!matchedCmd && commandMap) {
    const foundCmd = commandMap.get(q);
    if (foundCmd) {
      matchedCmd = buildDynamicCommandDetails(foundCmd, prefix);
    }
  }

  if (matchedCmd) {
    const aliasesText = matchedCmd.aliases.map(a => `\`${prefix}${a}\``).join(', ') || '`None`';
    const rawComponents = [
      {
        type: 10,
        content: `# ${NINJA_BULLET} Command Architecture: \`${prefix}${matchedCmd.name}\` ${NINJA_BULLET_RTL} | <a:03_tick_circle:1565665642084827206>

> -# **__Category:__** ${matchedCmd.category}

> -# **__Required Clearance:__** \`${matchedCmd.clearance}\`

> -# **__Aliases:__** ${aliasesText}

> -# **__Syntax:__** \`${matchedCmd.syntax.replace(/!/g, prefix)}\``
      },
      { type: 14, divider: true },
      {
        type: 10,
        content:
`### Purpose & Functional Objective
> -# **__${matchedCmd.purpose}__**

### Internal Architecture & Gateway Mechanics
${formatExplainerMarkdown(matchedCmd.architecture)}

### Verified Example
> \`${matchedCmd.example.replace(/!/g, prefix)}\``
      },
      { type: 14, divider: true },
      {
        type: 1,
        components: [
          { type: 2, custom_id: 'arch_home', label: 'Topic Directory', style: 2, emoji: { id: NAV_EMOJI_IDS.HOME } },
          { type: 2, custom_id: 'arch_close', label: 'Close', style: 2, emoji: { id: NAV_EMOJI_IDS.DELETE } }
        ]
      },
      { type: 14, divider: true },
      {
        type: 10,
        content: '-# **Athena Prime Deep-Dive Architecture Matrix · Unbypassable Security**'
      }
    ];

    return {
      type: 17,
      components: rawComponents
    };
  }

  // 3. Fallback: Return not found notice with topic directory
  return buildNotFoundContainer(topicOrCmd, prefix);
}

/**
 * Builds the Directory of all available Architecture Explanations.
 */
export function buildTopicsDirectoryContainer(prefix = '!') {
  const selectOptions = [
    {
      label: 'Synced Looping Animated GIF HUDs',
      description: 'Canvas-rendered animated looping HUDs & progress bars drawn in GIF',
      value: 'synced_gif_hud'
    },
    {
      label: 'AI & Celebrity TTS Voices Engine',
      description: '14 Celebrity voices, zero-latency DSP filtering & voice channel streaming',
      value: 'tts_voices'
    },
    {
      label: 'Advanced Trigger Systems',
      description: 'Ghost, Bounty XP, Time-variant & Tier-adaptive trigger engines',
      value: 'advanced_triggers'
    },
    {
      label: 'Welcome, Leave & Placeholders',
      description: 'Dynamic variable interpolation, {membercount}, ordinals & CV2 builder',
      value: 'welcome'
    },
    {
      label: 'Heuristic Threat Profiling',
      description: 'Adaptive staff baselining, ML profiling & threat signatures',
      value: 'learn'
    },
    {
      label: 'AI & System Intelligence',
      description: 'Damerau-Levenshtein typo correction, dynamic RAG & action buttons',
      value: 'athena'
    },
    {
      label: 'AI Announcement Studio',
      description: 'Neural prompt intake, custom emoji synthesis & live studio preview',
      value: 'aiannounce'
    },
    {
      label: 'Security & Role Exploits',
      description: 'Linked Roles, 60s audit threshold & zero-day wiretap',
      value: 'security'
    },
    {
      label: 'Security Telemetry & Trackers (!sectrack)',
      description: '16 Raw TLS + 8 HTTP/2, RateLimits, Audit Ring, O(1) WL, BotAdd & Recovery explained',
      value: 'sectrack'
    },
    {
      label: 'Persistence Sentinel Roles',
      description: 'Athena Unbypassable hierarchy & persistence sentinels',
      value: 'unbypassable'
    },
    {
      label: 'Onboarding Exploit Guard',
      description: 'Neutralize dangerous onboarding prompt roles',
      value: 'onboarding'
    },
    {
      label: 'Voice Grid & Dynamic JTC Hubs',
      description: 'Loop dragging, Server Tag drag, 4-tier JTC hubs & Anti-Nuke sync',
      value: 'voice'
    },
    {
      label: 'Server Tag Auto-VC Drag (0ms)',
      description: '0ms gateway tag detection, Extra Owner pause/resume & all 22 aliases',
      value: 'servertagdrag'
    },
    {
      label: 'Moderation & Mass Actions',
      description: 'Action velocity throttling & rogue admin defense',
      value: 'moderation'
    },
    {
      label: 'Automod & Filter Engine',
      description: 'Real-time regex, invite neutralization & filters',
      value: 'automod'
    },
    {
      label: 'Quarantine Containment',
      description: 'Zero-trust isolation & role strip caching',
      value: 'quarantine'
    },
    {
      label: 'Cloud Backup & Manifest',
      description: 'Encrypted snapshot serialization & 1-click restore',
      value: 'cloudsync'
    },
    {
      label: 'Access Control & Tiers',
      description: 'Database-backed three-tier authorization matrix',
      value: 'auth'
    }
  ];

  const rawComponents = [
    {
      type: 10,
      content: `# ${getRandomHeadingGlyph()} Architecture & Command Deep-Dive Explainer | <a:03_tick_circle:1565665642084827206>
> <a:uptime:1552608831060844575> **Welcome to the Athena Prime Architecture Explainer Engine!**
> Full technical breakdowns of Gateway wiretaps, velocity throttling, zero-day exploit mitigations, and execution mechanics.
> -# **__To inspect any command:__** Type \`${prefix}explain <command>\` (e.g. \`${prefix}explain kick\`, \`${prefix}explain tagdrag\`, \`${prefix}explain vcdrag\`)`
    },
    { type: 14, divider: true },
    {
      type: 10,
      content:
`### 1. Autonomous Security & Antinuke Architecture
> -# **__Under-the-Hood:__** Raw WebSocket wiretap (<1ms) intercepts unlogged Linked Role and Onboarding escalations via 60s audit threshold. Reinstates sentinel roles and quarantines offenders.
-# ${BULLET_EMOJI} **__Commands:__** \`unbypassable\`, \`antinuke\`, \`sectrack\`, \`combatops\`, \`firewall\`, \`neutralizeonboarding\`, \`scanserver\`, \`panic\`, \`quarantine\`, \`botwhitelist\`, \`spampermit\`, \`autonick\`, \`learn\`, \`modmode\`

### 2. Voice Grid, Server Tag Drag & Channel Architecture
> -# **__Under-the-Hood:__** Real-time \`voiceStateUpdate\` + \`userUpdate\` gateway listeners trigger 0ms VC drag on watched Server Tags, auto-stop on tag change, honor Extra Owner pause/resume, and run loop/mass voice moves cleanly.
-# ${BULLET_EMOJI} **__Commands:__** \`tagdrag\` (\`tdrag\`, \`servertagdrag\`, \`clandrag\`, +11 aliases), \`tagdragstop\` (\`tdragstop\`, \`tagstop\`), \`tagdragresume\` (\`tdragresume\`, \`tagresume\`), \`vcdrag\`, \`vcdragstop\`, \`massmove\`, \`massdc\`, \`muteall\`, \`jtc\`, \`vcprotect\`, \`cammode\`

### 3. Mass Moderation & Action Velocity Architecture
> -# **__Under-the-Hood:__** Sequential REST execution with hierarchy checks. Velocity tripwires (>3 actions/10s) quarantine rogue staff, while pre-action DMs and SQLite forensics record accountability.
-# ${BULLET_EMOJI} **__Commands:__** \`kick\`, \`ban\`, \`unban\`, \`tempban\`, \`massban\`, \`masskick\`, \`timeout\`, \`untimeout\`, \`warn\`, \`warnings\`, \`clearwarns\`, \`purge\`, \`slowmode\`, \`nuke\``
    },
    { type: 14, divider: true },
    {
      type: 10,
      content:
`### 4. Channel Lifecycle & ACL Isolation Architecture
> -# **__Under-the-Hood:__** Manipulates explicit @everyone and role overwrite bitmasks. Rewrites channel ACLs dynamically during lockdown, quarantine isolation, and metadata-preserving clones.
-# ${BULLET_EMOJI} **__Commands:__** \`lock\`, \`unlock\`, \`hide\`, \`unhide\`, \`nuke\`, \`quarantine\`

### 5. Role Hierarchy & Identity Persistence Architecture
> -# **__Under-the-Hood:__** Strict database ID binding immune to display spoofing. Manages join-time autoroles, dynamic member stripping, anti-strip self-healing triggers, and three-tier clearance.
-# ${BULLET_EMOJI} **__Commands:__** \`addrole\`, \`removerole\`, \`striproles\`, \`autorole\`, \`auth\`, \`tier\`

### 6. Automod, Regex & Phishing Defense Architecture
> -# **__Under-the-Hood:__** Pre-dispatch inspection. De-cloaks punycode URLs, executes compiled regex dictionaries, intercepts Discord invites in <1ms, and evaluates role bypass caches.
-# ${BULLET_EMOJI} **__Commands:__** \`automod\`, \`spampermit\`

### 7. Cloud Snapshot & State Restoration Architecture
> -# **__Under-the-Hood:__** Serializes full guild state (roles, permissions, channels, settings) into AES-encrypted JSON snapshots stored off-site for 1-click disaster recovery.
-# ${BULLET_EMOJI} **__Commands:__** \`backup\`, \`restore\`, \`setup\`

### 8. Athena AI Specialist & Neural Guide Architecture
> -# **__Under-the-Hood:__** Multi-tier RAG indexing 390+ commands (1,440+ triggers) with Damerau-Levenshtein typo auto-correction, 10m rolling thread memory, and dynamic grey action button synthesis.
-# ${BULLET_EMOJI} **__Commands:__** \`athena\`, \`ask\`, \`aimode\`, \`explain\``
    },
    { type: 14, divider: true },
    {
      type: 1,
      components: [
        {
          type: 3,
          custom_id: 'arch_select_topic',
          placeholder: 'Select an Architecture Deep-Dive Topic...',
          options: selectOptions
        }
      ]
    },
    { type: 14, divider: true },
    {
      type: 1,
      components: [
        { type: 2, custom_id: 'arch_topic_security', label: 'Security & Exploits', style: 2 },
        { type: 2, custom_id: 'arch_topic_athena', label: 'AI Architecture', style: 2 },
        { type: 2, custom_id: 'arch_topic_unbypassable', label: 'Sentinel Roles', style: 2 },
        { type: 2, custom_id: 'arch_topic_moderation', label: 'Mass Moderation', style: 2 },
        { type: 2, custom_id: 'arch_close', label: 'Close', style: 2, emoji: { id: NAV_EMOJI_IDS.DELETE } }
      ]
    },
    { type: 14, divider: true },
    {
      type: 10,
      content: '-# **Athena Prime Deep-Dive Architecture Matrix · Unbypassable Security**'
    }
  ];

  return {
    type: 17,
    components: rawComponents
  };
}

export const COMMAND_EXPLAINERS = DETAILED_COMMANDS;
