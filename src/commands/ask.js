import {
  getRandomHeadingGlyph,
  BULLET_EMOJI,
  TICK_EMOJI,
  WRONG_EMOJI,
  WARN_EMOJI,
  UPTIME_EMOJI
} from '../utils/emojis.js';
import {
  PermissionFlagsBits,
  MessageFlags,
  ChannelType,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelSelectMenuBuilder
} from 'discord.js';
import db from '../database.js';
import cv2, { sanitizeCV2Payload } from '../cv2.js';
import {
  generateAIResponse,
  getAiRuntimeStatus,
  formatAIToGreyMarkdown,
  extractDiscordMessageSummary,
  extractImageAttachments,
  extractAiAttachments,
  getChannelConversationHistory,
  recordChannelConversationTurn,
  clearChannelConversationHistory,
  splitConversationalChunks
} from '../utils/ai.js';
import { AI_PERSONAS } from '../utils/personaEngine.js';
import { AI_ACTION_DECLARATIONS, executeAiToolCall } from '../utils/aiActionExecutor.js';
import { cleanDisplayName, formatChannelLink, formatUserLink, isExtraOwnerOrHigher, isBotOwnerSync } from '../utils/helpers.js';

const AI_ALLOWED_CHANNEL_TYPES = [
  ChannelType.GuildText,
  ChannelType.GuildAnnouncement,
  ChannelType.PublicThread,
  ChannelType.PrivateThread,
  ChannelType.GuildVoice
];

function resolveLoadingEmoji() {
  return '<a:loading:1542155051286396938>';
}

export function canManageAiMode(guild, member, user) {
  const uid = user?.id || member?.id;
  if (!uid) return false;
  if (isBotOwnerSync(uid)) return true;
  if (!guild) return false;
  if (isExtraOwnerOrHigher(uid, guild)) return true;
  return Boolean(member?.permissions?.has?.(PermissionFlagsBits.Administrator));
}

export async function respondConversationalMessage(message, rawPromptText) {
  const attachedMedia = extractAiAttachments(message);
  let promptText = String(rawPromptText || '').trim() ||
    (attachedMedia.documents.length > 0
      ? 'Analyze this attached medical/document file and explain the key points simply.'
      : (attachedMedia.images.length > 0 ? 'Look at this attached image and help me with it.' : ''));
  if (!message?.channel || !promptText) return false;

  // Include embed title/metadata context if user sent a Klipy/Tenor/GIF link or meme embed
  if (Array.isArray(message.embeds) && message.embeds.length > 0) {
    const embTitle = message.embeds.map(e => e?.title || e?.description).filter(Boolean).join(' — ').trim();
    if (embTitle && !promptText.includes(embTitle)) {
      promptText = `${promptText} [Shared GIF/Embed Title: "${embTitle.slice(0, 140)}"]`;
    }
  }

  const channel = message.channel;
  const guild = message.guild || null;
  const user = message.author;
  const member = message.member || null;
  const speakerName = cleanDisplayName(member?.displayName || user?.globalName || user?.username || 'User');

  channel.sendTyping?.().catch(() => null);
  const typingTimer = setInterval(() => {
    channel.sendTyping?.().catch(() => null);
  }, 7000);
  typingTimer.unref?.();

  let aiResult;
  try {
    const [history, refMsg] = await Promise.all([
      getChannelConversationHistory(channel, message.id, message.client?.user?.id),
      message.reference?.messageId && typeof channel.messages?.fetch === 'function'
        ? Promise.resolve(channel.messages.cache?.get(message.reference.messageId) || channel.messages.fetch(message.reference.messageId).catch(() => null))
        : Promise.resolve(null)
    ]);

    const replyText = refMsg ? extractDiscordMessageSummary(refMsg) : '';
    const refMedia = refMsg ? extractAiAttachments(refMsg) : { images: [], documents: [] };
    const allImages = attachedMedia.images.length > 0 ? attachedMedia.images : refMedia.images;
    const allDocuments = attachedMedia.documents.length > 0 ? attachedMedia.documents : refMedia.documents;

    aiResult = await generateAIResponse(promptText, {
      guildId: guild?.id || null,
      guild,
      member,
      user,
      channel,
      client: message.client,
      speakerName,
      userTag: user?.tag,
      serverName: guild?.name,
      conversational: true,
      history,
      replyText,
      images: allImages,
      documents: allDocuments,
      tools: guild ? AI_ACTION_DECLARATIONS : undefined,
      onToolCall: guild
        ? (toolName, toolArgs) => executeAiToolCall(toolName, toolArgs, {
            message,
            guild,
            channel,
            member,
            user,
            client: message.client
          })
        : undefined,
      forceFresh: true
    });
  } finally {
    clearInterval(typingTimer);
  }

  if (aiResult?.alreadyReplied) {
    recordChannelConversationTurn(channel.id, 'user', speakerName, promptText);
    recordChannelConversationTurn(channel.id, 'assistant', 'Athena', aiResult.text || 'Action card sent.');
    return true;
  }

  let finalReplyText = aiResult?.success && aiResult.text ? String(aiResult.text).trim() : '';
  if (!finalReplyText && Array.isArray(aiResult?.executedActions) && aiResult.executedActions.length > 0) {
    const lastOk = aiResult.executedActions.findLast?.(a => a?.result?.ok) || aiResult.executedActions.find(a => a?.result?.ok);
    if (lastOk?.result?.summary) {
      finalReplyText = lastOk.result.summary;
    } else if (lastOk) {
      finalReplyText = `Done, executed \`${lastOk.name}\`.`;
    }
  }
  if (!finalReplyText) {
    finalReplyText = 'Sorry, AI response timed out right now — try sending that again.';
  }

  recordChannelConversationTurn(channel.id, 'user', speakerName, promptText);
  recordChannelConversationTurn(channel.id, 'assistant', 'Athena', finalReplyText);

  const chunks = splitConversationalChunks(finalReplyText, 1950);
  const allowedMentions = { parse: [], repliedUser: false };

  for (let i = 0; i < chunks.length; i++) {
    const content = chunks[i];
    if (i === 0) {
      await message.reply({ content, allowedMentions }).catch(async () => {
        await channel.send({ content, allowedMentions }).catch(() => null);
      });
    } else {
      await channel.send({ content, allowedMentions }).catch(() => null);
    }
  }
  return true;
}

/**
 * Builds an accent borderless CV2 container for explicit !ask / /ask command queries
 */
export function buildAICV2Container(user, prompt, aiResult, accentColor = '#00e5ff', guild = null) {
  const content = formatAIToGreyMarkdown(aiResult.text || 'No response generated.');
  const isMedical = Boolean(aiResult.medicalMode);
  const engineTitle = isMedical
    ? `Athena Clinical & Health Companion | ${TICK_EMOJI}`
    : `Athena Prime Neural Engine | ${TICK_EMOJI}`;
  const headerText =
    `### **${engineTitle}**\n` +
    `-# ${BULLET_EMOJI} **__Member:__** ${formatUserLink(user, guild)} \u00b7 **__Model:__** \`${aiResult.model}\` \u00b7 **__Latency:__** \`${aiResult.latencyMs}ms\`\n` +
    `-# ${BULLET_EMOJI} **__Prompt:__** *${prompt.length > 120 ? prompt.slice(0, 117) + '...' : prompt}*`;

  const footerText = isMedical
    ? `-# **Athena Medical Companion \u2022 Informational health guidance only — consult a licensed doctor for diagnosis or prescriptions**`
    : `-# **Athena Intelligence Matrix \u00b7 Natural & Server-Aware AI**`;

  const comps = [
    { type: 10, content: headerText },
    { type: 14, divider: true }
  ];

  const auxLength = headerText.length + footerText.length + 50;
  const maxContentBudget = Math.max(800, 3800 - auxLength);

  let safeContent = content;
  if (safeContent.length > maxContentBudget) {
    const notice = '\n-# *(Response condensed for Discord display limits. Ask follow-up questions for more details!)*';
    const targetCut = maxContentBudget - notice.length;
    let cutIdx = safeContent.lastIndexOf('\n\n', targetCut);
    if (cutIdx === -1 || cutIdx < targetCut * 0.65) cutIdx = safeContent.lastIndexOf('\n', targetCut);
    if (cutIdx === -1 || cutIdx < targetCut * 0.65) {
      cutIdx = safeContent.lastIndexOf('. ', targetCut);
      if (cutIdx !== -1) cutIdx += 1;
    }
    if (cutIdx === -1 || cutIdx < targetCut * 0.5) cutIdx = targetCut;
    let trimmed = safeContent.slice(0, cutIdx).trim();
    if ((trimmed.match(/```/g) || []).length % 2 !== 0) trimmed += '\n```';
    safeContent = trimmed + notice;
  }

  comps.push({ type: 10, content: safeContent });
  if (aiResult.imageUrl) {
    comps.push({
      type: 12,
      items: [{ media: { url: aiResult.imageUrl } }]
    });
  }
  comps.push({ type: 14, divider: true });
  comps.push({ type: 10, content: footerText });

  return sanitizeCV2Payload({
    type: 17,
    components: comps
  });
}

export async function buildAiModePanel(guild, noticeText = '') {
  const cfg = db.getGuildConfig(guild.id) || {};
  const prefix = cfg.prefix || '!';
  const isEnabled = Boolean(cfg.aiModeEnabled);
  const mentionEnabled = cfg.aiMentionEnabled !== false;
  const channelIds = db.getAiChannels ? db.getAiChannels(guild.id) : (cfg.aiChannelId ? [cfg.aiChannelId] : []);
  const personaKey = db.getGuildPersona?.(guild.id) || 'default';
  const personaName = AI_PERSONAS[personaKey]?.name || 'Athena Prime';

  const resolvedLinks = [];
  const validDefaultIds = [];
  for (const cid of channelIds) {
    const ch = guild.channels.cache.get(cid) || await guild.channels.fetch(cid).catch(() => null);
    if (ch) {
      resolvedLinks.push(formatChannelLink(ch, guild));
      validDefaultIds.push(ch.id);
    } else {
      resolvedLinks.push(`\`Missing Channel (${cid})\``);
    }
  }

  const noticeBlock = noticeText ? `> ${TICK_EMOJI} ${noticeText}\n\n` : '';
  const channelSummary = resolvedLinks.length > 0 ? resolvedLinks.join(', ') : '`None Bound (Select a channel below or bind this channel)`';

  const rtStatus = getAiRuntimeStatus();
  const activeEngineLabel = rtStatus.openaiConfigured
    ? (rtStatus.openaiBillingBlocked
        ? `Gemini 3.6 Flash Fallback (OpenAI credits exhausted: renew billing for ChatGPT ${rtStatus.openaiModel})`
        : `ChatGPT (${rtStatus.openaiModel})`)
    : 'Gemini 3.6 Flash (Add OPENAI_API_KEY in .env for ChatGPT)';

  const bodyText =
    noticeBlock +
    `### **Conversational Athena AI Status**\n` +
    `> -# ${UPTIME_EMOJI} **AI Mode State:** ${isEnabled ? '`ACTIVE & CONVERSATIONAL`' : '`DISABLED (Standby)`'}\n` +
    `> -# ${BULLET_EMOJI} **AI Engine:** \`${activeEngineLabel}\`\n` +
    `> -# ${BULLET_EMOJI} **Bound AI Channels:** ${channelSummary}\n` +
    `> -# ${BULLET_EMOJI} **@Mention & Reply Chat:** ${mentionEnabled ? '`ENABLED (Replies when mentioned/replied anywhere)`' : '`BOUND CHANNELS ONLY`'}\n` +
    `> -# ${BULLET_EMOJI} **Personality Profile:** \`${personaName}\` \u2022 **Languages:** \`English, Tamil (\u0BA4\u0BAE\u0BBF\u0BB4\u0BCD), Tanglish\`` + `\n` +
    `> -# ${BULLET_EMOJI} **Capabilities:** \`Server-Aware Ops, Vision, PDF/Lab & Medical Triage Companion (!med)\`\n\n` +
    `### **Quick Commands & Binding**\n` +
    `> -# ${BULLET_EMOJI} \`${prefix}aimode on [#channel]\` / \`${prefix}aimode off\` \u2014 Enable or disable AI Mode\n` +
    `> -# ${BULLET_EMOJI} \`${prefix}aimode #channel\` or \`${prefix}aimode bind\` \u2014 Bind target or current channel directly\n` +
    `> -# ${BULLET_EMOJI} \`${prefix}aimode unbind\` \u2014 Remove bound AI channels\n` +
    `> -# ${BULLET_EMOJI} \`${prefix}aimode mention on|off\` \u2014 Toggle @Athena & reply conversations outside AI channels`;

  const channelSelect = new ChannelSelectMenuBuilder()
    .setCustomId('aimode_channel_select')
    .setPlaceholder('Select up to 5 channels for natural Athena AI chat...')
    .setChannelTypes(...AI_ALLOWED_CHANNEL_TYPES)
    .setMinValues(0)
    .setMaxValues(5);

  if (validDefaultIds.length > 0) {
    channelSelect.setDefaultChannels(validDefaultIds.slice(0, 5));
  }

  const rowSelect = new ActionRowBuilder().addComponents(channelSelect);
  const rowButtons = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('aimode_toggle_btn')
      .setLabel(isEnabled ? 'Disable AI Mode' : 'Enable AI Mode')
      .setStyle(isEnabled ? ButtonStyle.Danger : ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId('aimode_bind_here')
      .setLabel('Bind Current Channel')
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId('aimode_mention_toggle')
      .setLabel(mentionEnabled ? '@Mention Chat: ON' : '@Mention Chat: OFF')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('aimode_unbind_all')
      .setLabel('Unbind All Channels')
      .setStyle(ButtonStyle.Secondary)
  );

  const container = sanitizeCV2Payload({
    type: 17,
    components: [
      { type: 10, content: `# ${getRandomHeadingGlyph()} Athena Conversational AI Manager | ${TICK_EMOJI}` },
      { type: 14, divider: true },
      { type: 10, content: bodyText },
      { type: 14, divider: true },
      { type: 10, content: `-# **Athena Prime Conversational Core \u2022 Pick channels below to bind instantly**` }
    ]
  });

  return {
    components: [container, rowSelect, rowButtons],
    files: [],
    flags: MessageFlags.IsComponentsV2
  };
}

async function resolveTargetChannelsFromMessage(message, tokens = []) {
  const found = [];
  if (message.mentions?.channels?.size > 0) {
    for (const ch of message.mentions.channels.values()) {
      if (!found.some(x => x.id === ch.id)) found.push(ch);
    }
  }
  for (const tok of tokens) {
    const clean = String(tok || '').replace(/[<#>]/g, '').trim();
    if (/^\d{15,22}$/.test(clean)) {
      const ch = message.guild.channels.cache.get(clean) || await message.guild.channels.fetch(clean).catch(() => null);
      if (ch && !found.some(x => x.id === ch.id)) found.push(ch);
    }
  }
  return found;
}

export const commands = [
  // --- ASK COMMAND ---
  {
    name: 'ask',
    description: 'Ask Athena AI any question with live server self-awareness and multilingual fluency.',
    category: 'utility',
    aliases: ['ai', 'neural', 'gemini'],
    options: [
      {
        name: 'prompt',
        description: 'Your question, symptoms, or instructions for Athena AI',
        type: 3, // STRING
        required: true
      },
      {
        name: 'attachment',
        description: 'Optional image or PDF report/prescription to analyze',
        type: 11, // ATTACHMENT
        required: false
      }
    ],
    async executePrefix(message, args) {
      // Allow !ai on/off/#channel/bind/unbind/status/mention to route seamlessly to aimode management
      const invokedWith = message.content.trim().split(/ +/)[0]?.toLowerCase() || '';
      const firstArg = (args[0] || '').toLowerCase();
      if (
        invokedWith.endsWith('ai') &&
        (['on', 'enable', 'off', 'disable', 'channel', 'ch', 'bind', 'add', 'remove', 'rm', 'unbind', 'clear', 'status', 'mention', 'mentions', 'panel'].includes(firstArg) ||
         /^<#\d{15,22}>$/.test(args[0] || '') ||
         args.length === 0)
      ) {
        const aimodeCmd = commands.find(c => c.name === 'aimode');
        if (aimodeCmd) return aimodeCmd.executePrefix(message, args);
      }

      const ownMedia = extractAiAttachments(message);
      const refMsg = (message.reference?.messageId && typeof message.channel?.messages?.fetch === 'function')
        ? (message.channel.messages.cache?.get(message.reference.messageId) || await message.channel.messages.fetch(message.reference.messageId).catch(() => null))
        : null;
      const refMedia = refMsg ? extractAiAttachments(refMsg) : { images: [], documents: [] };
      const allImages = ownMedia.images.length > 0 ? ownMedia.images : refMedia.images;
      const allDocuments = ownMedia.documents.length > 0 ? ownMedia.documents : refMedia.documents;

      let prompt = args.join(' ').trim();
      if (!prompt && (allImages.length > 0 || allDocuments.length > 0)) {
        prompt = allDocuments.length > 0
          ? 'Analyze this attached medical report or document clearly in simple terms.'
          : 'Analyze this attached image or prescription clearly and helpfully.';
      }
      if (!prompt) {
        return message.reply({
          components: [
            cv2.buildContainer(
              `Athena Neural Engine | ${WARN_EMOJI}`,
              'Please provide a question, attach an image/PDF, or reply to a message.\n\n-# **__Usage:__** `!ask <question>` · `!med <health/lab/rx query>` · `/ask <prompt>`'
            )
          ],
          flags: MessageFlags.IsComponentsV2
        });
      }

      const cfg = db.getGuildConfig(message.guild?.id || '0');
      const accentColor = cfg?.accentColor || '#00e5ff';
      const loadingEmoji = resolveLoadingEmoji();

      const thinkingContainer = {
        type: 17,
        components: [{ type: 10, content: `-# ${loadingEmoji} **Athena is thinking...**` }]
      };

      const thinkingMsg = await message.reply({
        components: [thinkingContainer],
        flags: MessageFlags.IsComponentsV2
      }).catch(() => null);

      const speakerName = cleanDisplayName(message.member?.displayName || message.author.globalName || message.author.username);
      const aiResult = await generateAIResponse(prompt, {
        guildId: message.guild?.id,
        guild: message.guild,
        member: message.member,
        user: message.author,
        channel: message.channel,
        client: message.client,
        speakerName,
        userTag: message.author.tag,
        serverName: message.guild?.name,
        replyText: refMsg ? extractDiscordMessageSummary(refMsg) : '',
        images: allImages,
        documents: allDocuments,
        forceFresh: true
      });

      if (!aiResult.success) {
        const errorContainer = {
          type: 17,
          components: [
            {
              type: 10,
              content:
                `### **Neural Engine Advisory** | ${WARN_EMOJI}\n` +
                `-# ${BULLET_EMOJI} **__Status:__** \`Failed to synthesize\`\n` +
                `-# ${BULLET_EMOJI} **__Error:__** ${aiResult.error || 'Connection timed out'}`
            }
          ]
        };
        if (thinkingMsg) {
          try {
            await cv2.edit(thinkingMsg, { components: [errorContainer], flags: MessageFlags.IsComponentsV2 });
            return;
          } catch {
            await thinkingMsg.delete().catch(() => null);
          }
        }
        return message.reply({ components: [errorContainer], flags: MessageFlags.IsComponentsV2 }).catch(() => null);
      }

      const container = buildAICV2Container(message.author, prompt, aiResult, accentColor, message.guild);
      if (thinkingMsg) {
        try {
          await cv2.edit(thinkingMsg, { components: [container], flags: MessageFlags.IsComponentsV2 });
          return;
        } catch {
          await thinkingMsg.delete().catch(() => null);
        }
      }
      return message.reply({ components: [container], flags: MessageFlags.IsComponentsV2 }).catch(() => null);
    },

    async executeSlash(interaction) {
      const loadingEmoji = resolveLoadingEmoji();
      const thinkingContainer = {
        type: 17,
        components: [{ type: 10, content: `-# ${loadingEmoji} **Athena is thinking...**` }]
      };

      await interaction.reply({
        components: [thinkingContainer],
        flags: MessageFlags.IsComponentsV2
      }).catch(async () => {
        await interaction.deferReply().catch(() => null);
      });

      const prompt = interaction.options.getString('prompt');
      const slashAtt = interaction.options?.getAttachment?.('attachment') || null;
      const slashMedia = slashAtt ? extractAiAttachments({ attachments: [slashAtt] }) : { images: [], documents: [] };
      const cfg = db.getGuildConfig(interaction.guild?.id || '0');
      const accentColor = cfg?.accentColor || '#00e5ff';
      const speakerName = cleanDisplayName(interaction.member?.displayName || interaction.user.globalName || interaction.user.username);

      const aiResult = await generateAIResponse(prompt, {
        guildId: interaction.guild?.id,
        guild: interaction.guild,
        member: interaction.member,
        user: interaction.user,
        channel: interaction.channel,
        client: interaction.client,
        speakerName,
        userTag: interaction.user.tag,
        serverName: interaction.guild?.name,
        images: slashMedia.images,
        documents: slashMedia.documents,
        forceFresh: true
      });

      if (!aiResult.success) {
        const errorContainer = {
          type: 17,
          components: [
            {
              type: 10,
              content:
                `### **Neural Engine Advisory** | ${WARN_EMOJI}\n` +
                `-# ${BULLET_EMOJI} **__Status:__** \`Failed to synthesize\`\n` +
                `-# ${BULLET_EMOJI} **__Error:__** ${aiResult.error || 'Connection timed out'}`
            }
          ]
        };
        return interaction.editReply({ components: [errorContainer], flags: MessageFlags.IsComponentsV2 });
      }

      const container = buildAICV2Container(interaction.user, prompt, aiResult, accentColor, interaction.guild);
      return interaction.editReply({ components: [container], flags: MessageFlags.IsComponentsV2 });
    }
  },

  // --- AIMODE COMMAND ---
  {
    name: 'aimode',
    aliases: ['athenaai', 'askai', 'aichannel'],
    description: 'Configure conversational Athena AI mode, bind AI chat channels, and toggle mention replies.',
    category: 'utility',
    permissions: [PermissionFlagsBits.Administrator],
    options: [
      {
        name: 'status',
        description: 'Open interactive Athena AI Mode Manager & channel picker',
        type: 1
      },
      {
        name: 'toggle',
        description: 'Enable or disable conversational AI mode (optionally bind a channel right away)',
        type: 1,
        options: [
          {
            name: 'state',
            description: 'Turn AI mode on or off',
            type: 3,
            required: true,
            choices: [
              { name: 'Enable (ON)', value: 'on' },
              { name: 'Disable (OFF)', value: 'off' }
            ]
          },
          {
            name: 'channel',
            description: 'Optional channel to bind immediately for Athena AI conversation',
            type: 7,
            required: false
          }
        ]
      },
      {
        name: 'channel',
        description: 'Bind, add, remove, or unbind dedicated AI conversation channels',
        type: 1,
        options: [
          {
            name: 'target',
            description: 'Target channel (omit to bind current channel or unbind via action)',
            type: 7,
            required: false
          },
          {
            name: 'action',
            description: 'How to update bound AI channels',
            type: 3,
            required: false,
            choices: [
              { name: 'Set as Primary AI Channel', value: 'set' },
              { name: 'Add to Bound AI Channels', value: 'add' },
              { name: 'Remove This Channel', value: 'remove' },
              { name: 'Unbind All AI Channels', value: 'unbind_all' }
            ]
          }
        ]
      },
      {
        name: 'mention',
        description: 'Toggle natural @Athena mention & reply conversations outside bound AI channels',
        type: 1,
        options: [
          {
            name: 'state',
            description: 'Enable or disable @Athena mention replies',
            type: 3,
            required: true,
            choices: [
              { name: 'Enable @Mention Replies', value: 'on' },
              { name: 'Bound Channels Only', value: 'off' }
            ]
          }
        ]
      }
    ],
    async executePrefix(message, args) {
      const guild = message.guild;
      if (!guild) return;
      const guildId = guild.id;
      const sub = (args[0] || '').toLowerCase().trim();

      // Smart !ai routing: if invoked via !ai <normal question> instead of an aimode subcommand, answer directly
      const isAimodeSub = ['on', 'enable', 'off', 'disable', 'channel', 'ch', 'bind', 'add', 'remove', 'rm', 'unbind', 'clear', 'status', 'info', 'mention', 'mentions', 'panel', ''].includes(sub) ||
        /^<#\d{15,22}>$/.test(args[0] || '') ||
        /^\d{15,22}$/.test(args[0] || '');

      if (!isAimodeSub && args.length > 0) {
        const promptText = args.join(' ').trim();
        await respondConversationalMessage(message, promptText);
        return;
      }

      if (!canManageAiMode(guild, message.member, message.author)) {
        return message.reply(cv2.danger(
          `Access Denied | ${WRONG_EMOJI}`,
          `${formatUserLink(message.author, guild)} Configuring AI Mode is restricted to **Extra Owners**, **Server Owner**, and **Bot Owner**.`
        )).catch(() => null);
      }

      if (sub === 'on' || sub === 'enable') {
        const mentioned = await resolveTargetChannelsFromMessage(message, args.slice(1));
        if (mentioned.length > 0) {
          const merged = [...db.getAiChannels(guildId), ...mentioned.map(c => c.id)];
          db.setAiChannels(guildId, merged, { aiModeEnabled: true });
          const panel = await buildAiModePanel(guild, `AI Mode activated and synced with ${mentioned.map(c => formatChannelLink(c, guild)).join(', ')}!`);
          return message.reply(panel);
        }
        db.updateGuildConfig(guildId, { aiModeEnabled: true });
        const existing = db.getAiChannels(guildId);
        const note = existing.length > 0
          ? 'Conversational AI Mode enabled!'
          : 'Conversational AI Mode enabled! Pick channels below or click **Bind Current Channel**.';
        return message.reply(await buildAiModePanel(guild, note));
      }

      if (sub === 'off' || sub === 'disable') {
        db.updateGuildConfig(guildId, { aiModeEnabled: false });
        return message.reply(await buildAiModePanel(guild, 'Conversational AI Mode disabled. Explicit `!ask` / `/ask` commands still work anytime.'));
      }

      if (sub === 'mention' || sub === 'mentions') {
        const val = (args[1] || '').toLowerCase();
        const cfg = db.getGuildConfig(guildId);
        const nextMention = val === 'on' || val === 'enable' ? true : val === 'off' || val === 'disable' ? false : !(cfg.aiMentionEnabled !== false);
        db.updateGuildConfig(guildId, { aiMentionEnabled: nextMention });
        return message.reply(await buildAiModePanel(guild, `@Athena mention & reply chat set to \`${nextMention ? 'ENABLED' : 'BOUND CHANNELS ONLY'}\`.`));
      }

      if (sub === 'unbind' || sub === 'clear') {
        for (const oldId of db.getAiChannels(guildId)) clearChannelConversationHistory(oldId);
        db.setAiChannels(guildId, []);
        return message.reply(await buildAiModePanel(guild, 'All bound AI chat channels have been unbound.'));
      }

      if (sub === 'remove' || sub === 'rm') {
        const targets = await resolveTargetChannelsFromMessage(message, args.slice(1));
        const removeIds = targets.length > 0 ? targets.map(c => c.id) : [message.channel.id];
        for (const id of removeIds) clearChannelConversationHistory(id);
        const remaining = db.getAiChannels(guildId).filter(id => !removeIds.includes(id));
        db.setAiChannels(guildId, remaining);
        return message.reply(await buildAiModePanel(guild, 'Removed channel from AI Mode bindings.'));
      }

      if (sub === 'bind' || sub === 'add' || sub === 'channel' || sub === 'ch' || /^<#\d{15,22}>$/.test(args[0] || '') || /^\d{15,22}$/.test(args[0] || '')) {
        const secondArg = (args[1] || '').toLowerCase();
        if (['off', 'none', 'clear', 'unbind', 'remove'].includes(secondArg)) {
          for (const oldId of db.getAiChannels(guildId)) clearChannelConversationHistory(oldId);
          db.setAiChannels(guildId, []);
          return message.reply(await buildAiModePanel(guild, 'Bound AI chat channel cleared.'));
        }
        const searchTokens = (sub === 'channel' || sub === 'ch' || sub === 'bind' || sub === 'add') ? args.slice(1) : args;
        const targets = await resolveTargetChannelsFromMessage(message, searchTokens);
        const targetList = targets.length > 0 ? targets : [message.channel];
        if (sub === 'add') {
          const merged = [...db.getAiChannels(guildId), ...targetList.map(c => c.id)];
          db.setAiChannels(guildId, merged, { aiModeEnabled: true });
        } else {
          db.setAiChannels(guildId, targetList.map(c => c.id), { aiModeEnabled: true });
        }
        return message.reply(await buildAiModePanel(guild, `AI Mode enabled & bound to ${targetList.map(c => formatChannelLink(c, guild)).join(', ')}!`));
      }

      return message.reply(await buildAiModePanel(guild));
    },

    async executeSlash(interaction) {
      const guild = interaction.guild;
      if (!guild) return;
      if (!canManageAiMode(guild, interaction.member, interaction.user)) {
        return interaction.reply({
          ...cv2.danger(
            `Access Denied | ${WRONG_EMOJI}`,
            `${formatUserLink(interaction.user, guild)} Configuring AI Mode is restricted to **Extra Owners**, **Server Owner**, and **Bot Owner**.`
          ),
          flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral
        });
      }

      const guildId = guild.id;
      const sub = interaction.options.getSubcommand();

      if (sub === 'toggle') {
        const state = interaction.options.getString('state') === 'on';
        const optionalChan = interaction.options.getChannel('channel');
        if (optionalChan) {
          const existing = db.getAiChannels(guildId);
          if (state) {
            const merged = [...existing, optionalChan.id];
            db.setAiChannels(guildId, merged, { aiModeEnabled: true });
            return interaction.reply(await buildAiModePanel(
              guild,
              `AI Mode activated & synced with ${formatChannelLink(optionalChan, guild)}.`
            ));
          }
          clearChannelConversationHistory(optionalChan.id);
          const remaining = existing.filter(id => id !== optionalChan.id);
          db.setAiChannels(guildId, remaining, { aiModeEnabled: remaining.length > 0 });
          return interaction.reply(await buildAiModePanel(
            guild,
            `Removed ${formatChannelLink(optionalChan, guild)} from active AI Mode.`
          ));
        }
        db.updateGuildConfig(guildId, { aiModeEnabled: state });
        const hasChannels = db.getAiChannels(guildId).length > 0;
        const note = state
          ? (hasChannels ? 'Conversational AI Mode activated!' : 'Conversational AI Mode activated! Pick a channel from the menu below or click **Bind Current Channel**.')
          : 'Conversational AI Mode disabled.';
        return interaction.reply(await buildAiModePanel(guild, note));
      }

      if (sub === 'channel') {
        const target = interaction.options.getChannel('target');
        const action = interaction.options.getString('action') || (target ? 'set' : null);

        if (action === 'unbind_all') {
          for (const oldId of db.getAiChannels(guildId)) clearChannelConversationHistory(oldId);
          db.setAiChannels(guildId, []);
          return interaction.reply(await buildAiModePanel(guild, 'All dedicated AI channels unbound.'));
        }
        if (action === 'remove') {
          const rmId = target?.id || interaction.channel?.id;
          clearChannelConversationHistory(rmId);
          const next = db.getAiChannels(guildId).filter(id => id !== rmId);
          db.setAiChannels(guildId, next);
          return interaction.reply(await buildAiModePanel(guild, `Removed ${formatChannelLink(target || interaction.channel, guild)} from AI Mode.`));
        }
        if (target) {
          const nextIds = action === 'add' ? [...db.getAiChannels(guildId), target.id] : [target.id];
          db.setAiChannels(guildId, nextIds, { aiModeEnabled: true });
          return interaction.reply(await buildAiModePanel(guild, `AI Mode bound to ${formatChannelLink(target, guild)}!`));
        }
        // No target passed: bind current channel if not already bound, or open panel if already bound
        const currentIds = db.getAiChannels(guildId);
        if (interaction.channel?.id && !currentIds.includes(interaction.channel.id)) {
          db.setAiChannels(guildId, [interaction.channel.id], { aiModeEnabled: true });
          return interaction.reply(await buildAiModePanel(guild, `Bound current channel ${formatChannelLink(interaction.channel, guild)} and enabled AI Mode!`));
        }
        return interaction.reply(await buildAiModePanel(guild, 'Use the channel selector below to update bound AI channels or click **Unbind All Channels**.'));
      }

      if (sub === 'mention') {
        const nextMention = interaction.options.getString('state') === 'on';
        db.updateGuildConfig(guildId, { aiMentionEnabled: nextMention });
        return interaction.reply(await buildAiModePanel(guild, `@Athena mention & reply conversations set to \`${nextMention ? 'ENABLED' : 'BOUND CHANNELS ONLY'}\`.`));
      }

      return interaction.reply(await buildAiModePanel(guild));
    }
  }
];

export default commands;
