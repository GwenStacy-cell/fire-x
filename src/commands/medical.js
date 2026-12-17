import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  MessageFlags
} from 'discord.js';
import db from '../database.js';
import cv2, { sanitizeCV2Payload } from '../cv2.js';
import {
  generateAIResponse,
  extractAiAttachments,
  extractDiscordMessageSummary,
  formatAIToGreyMarkdown
} from '../utils/ai.js';
import {
  getRandomHeadingGlyph,
  BULLET_EMOJI,
  TICK_EMOJI,
  WARN_EMOJI,
  UPTIME_EMOJI,
  NAV_EMOJI_IDS
} from '../utils/emojis.js';
import { cleanDisplayName, formatUserLink } from '../utils/helpers.js';

const LOADING_EMOJI = '<a:loading:1542155051286396938>';

export function buildMedicalEmergencyCard(guild = null) {
  const cfg = db.getGuildConfig(guild?.id || '0');
  const prefix = cfg?.prefix || '!';
  return sanitizeCV2Payload({
    components: [
      {
        type: 17,
        accent_color: 0xed4245,
        components: [
          {
            type: 10,
            content: `# ${getRandomHeadingGlyph()} Emergency Red-Flag Triage Guide | ${WARN_EMOJI}\n` +
              `> -# ${UPTIME_EMOJI} Seek immediate emergency medical care or call emergency services (**112** / **108** / **911** / **999**) if ANY of these occur:`
          },
          { type: 14, divider: true },
          {
            type: 10,
            content:
              `-# **Cardiac & Breathing Emergencies**\n` +
              `> -# ${BULLET_EMOJI} **Chest Pain / Pressure:** Crushing chest tightness or pain spreading to the left arm, jaw, neck, or back.\n` +
              `> -# ${BULLET_EMOJI} **Breathing Distress:** Difficulty speaking full sentences, severe wheezing, blue/grey lips, or sudden oxygen drop (\`SpO2 < 92%\`).\n\n` +
              `-# **Brain, Neurological & Severe Reactions (FAST)**\n` +
              `> -# ${BULLET_EMOJI} **Stroke Signs:** Facial drooping, sudden weakness/numbness on one side, slurred speech, or sudden vision loss.\n` +
              `> -# ${BULLET_EMOJI} **Anaphylaxis:** Rapid lip/tongue/throat swelling, widespread hives, or dizziness after a sting, food, or drug.\n` +
              `> -# ${BULLET_EMOJI} **Other Urgent Signs:** Uncontrolled bleeding, coughing/vomiting blood, seizure, confusion/unconsciousness, stiff neck with high fever, or fever \`>= 38 C / 100.4 F\` in an infant under 3 months.\n\n` +
              `-# **24/7 Mental Health & Crisis Support**\n` +
              `> -# ${BULLET_EMOJI} **India Tele-MANAS:** \`14416\` or \`1800-891-4416\` · **US/Canada:** Call/Text \`988\` · **UK NHS:** \`111\` / \`999\``
          },
          { type: 14, divider: true },
          {
            type: 10,
            content: `-# Use \`${prefix}medical <your question>\` or DM me directly for private symptom, lab report, or prescription guidance.`
          }
        ]
      }
    ],
    flags: MessageFlags.IsComponentsV2
  });
}

export function buildMedicalHubPayload(user, guild = null) {
  const cfg = db.getGuildConfig(guild?.id || '0');
  const prefix = cfg?.prefix || '!';
  const userLink = formatUserLink(user, guild);

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('med_open_symptom').setLabel('Check Symptoms').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId('med_open_rx').setLabel('Decode Medicine / Lab').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('med_btn_emergency').setLabel('Emergency Red Flags').setStyle(ButtonStyle.Danger),
    new ButtonBuilder().setCustomId('med_btn_close').setEmoji(NAV_EMOJI_IDS.DELETE).setStyle(ButtonStyle.Secondary)
  );

  return sanitizeCV2Payload({
    components: [
      {
        type: 17,
        components: [
          {
            type: 10,
            content:
              `# ${getRandomHeadingGlyph()} Athena Medical & Health Companion | ${TICK_EMOJI}\n` +
              `> -# ${UPTIME_EMOJI} **Ready for ${userLink}** · August-AI-style plain-language medical, lab report, and prescription assistant.`
          },
          { type: 14, divider: true },
          {
            type: 10,
            content:
              `-# **What I Can Help With (Images, PDFs & Chat)**\n` +
              `> -# ${BULLET_EMOJI} **Symptom Check & Triage:** \`${prefix}med fever, headache since 2 days\` *(structured follow-up & safe care)*\n` +
              `> -# ${BULLET_EMOJI} **Lab & Blood Report Analyzer:** Attach a **PDF** or **photo** with \`${prefix}med analyze this CBC\` (or paste values)\n` +
              `> -# ${BULLET_EMOJI} **Prescription & Pill Decoder:** Attach a Rx photo or ask \`${prefix}med Pan-D + Dolo 650 1-0-1\` for interactions & timing\n` +
              `> -# ${BULLET_EMOJI} **Wellness, Diet & Mental Support:** \`${prefix}med diet for low vitamin D & tiredness\`\n` +
              `> -# ${BULLET_EMOJI} **Private WhatsApp-Style DM:** DM me \`!med <question or report>\` directly to keep health queries private!\n` +
              `> -# ${BULLET_EMOJI} **Multilingual:** Ask in **English**, **Tamil**, or **Tanglish** (or server-wide \`${prefix}persona medical\`).`
          },
          { type: 14, divider: true },
          row.toJSON(),
          { type: 14, divider: true },
          {
            type: 10,
            content: `-# **Athena Medical Companion · Educational health guidance only — consult a licensed doctor for diagnosis/prescriptions**`
          }
        ]
      }
    ],
    flags: MessageFlags.IsComponentsV2
  });
}

export function buildMedicalResultContainer(user, prompt, aiResult, guild = null, { includeButtons = true } = {}) {
  const formatted = formatAIToGreyMarkdown(aiResult.text || 'No response generated.');
  const headerText =
    `### **Athena Clinical & Health Companion** | ${TICK_EMOJI}\n` +
    `-# ${BULLET_EMOJI} **__Member:__** ${formatUserLink(user, guild)} \u00b7 **__Engine:__** \`${aiResult.model}\` \u00b7 **__Latency:__** \`${aiResult.latencyMs}ms\`\n` +
    `-# ${BULLET_EMOJI} **__Inquiry:__** *${prompt.length > 110 ? prompt.slice(0, 107) + '...' : prompt}*`;

  const footerText =
    `-# **Athena Medical Companion \u2022 Informational health guidance only — consult a licensed clinician before changing treatment**`;

  const actionRow = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('med_followup_modal').setLabel('Ask Follow-Up').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId('med_btn_emergency').setLabel('Red Flags Guide').setStyle(ButtonStyle.Danger)
  );

  const auxLen = headerText.length + footerText.length + (includeButtons ? 140 : 60);
  const maxBody = Math.max(800, 3750 - auxLen);
  let body = formatted;
  if (body.length > maxBody) {
    const note = '\n-# *(Trimmed for Discord card limit — click **Ask Follow-Up** or reply with `!med` for the next section.)*';
    const cutTarget = maxBody - note.length;
    let cutIdx = body.lastIndexOf('\n\n', cutTarget);
    if (cutIdx < cutTarget * 0.6) cutIdx = body.lastIndexOf('\n', cutTarget);
    if (cutIdx < cutTarget * 0.5) cutIdx = cutTarget;
    body = body.slice(0, cutIdx).trim() + note;
  }

  const comps = [
    { type: 10, content: headerText },
    { type: 14, divider: true },
    { type: 10, content: body }
  ];
  if (includeButtons) {
    comps.push(actionRow.toJSON());
  }
  comps.push({ type: 14, divider: true });
  comps.push({ type: 10, content: footerText });

  return sanitizeCV2Payload({
    components: [{ type: 17, components: comps }],
    flags: MessageFlags.IsComponentsV2
  });
}

function buildFocusedMedicalPrompt(mode, rawPrompt, hasDocs, hasImgs) {
  const base = String(rawPrompt || '').trim();
  if (mode === 'lab') {
    return base
      ? `[Lab / Diagnostic Report Request]: ${base}`
      : 'Please review the attached lab/blood test report: list abnormal vs normal markers with standard reference ranges, explain what they mean simply, and suggest doctor follow-up questions.';
  }
  if (mode === 'rx') {
    return base
      ? `[Prescription / Medication Request]: ${base}`
      : 'Please decode the attached prescription or medicine image: explain generic names, uses, timing/food instructions, safety warnings, and note clearly if anything is hard to read.';
  }
  if (mode === 'wellness') {
    return `[Nutrition & Wellness Request]: ${base || 'Share practical nutrition, sleep, and preventive wellness advice.'}`;
  }
  if (!base) {
    if (hasDocs) return 'Analyze this attached medical report or document clearly in simple terms.';
    if (hasImgs) return 'Analyze this attached medical image, prescription, or medicine strip clearly in simple terms.';
  }
  return base;
}

export async function runMedicalQuery({
  prompt,
  guild = null,
  member = null,
  user,
  channel = null,
  client = null,
  replyText = '',
  images = [],
  documents = []
}) {
  const speakerName = cleanDisplayName(member?.displayName || user?.globalName || user?.username || 'User');
  return generateAIResponse(prompt, {
    guildId: guild?.id || null,
    guild,
    member,
    user,
    channel,
    client,
    speakerName,
    userTag: user?.tag,
    serverName: guild?.name,
    personaOverride: 'medical',
    medicalMode: true,
    replyText,
    images,
    documents,
    forceFresh: true
  });
}

export async function handleMedicalInteraction(interaction) {
  if (!interaction?.customId?.startsWith('med_')) return false;
  const cid = interaction.customId;

  if (cid === 'med_btn_close') {
    await interaction.message?.delete?.().catch(() => null);
    return true;
  }

  if (cid === 'med_btn_emergency') {
    await interaction.reply({
      ...buildMedicalEmergencyCard(interaction.guild),
      flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral
    }).catch(() => null);
    return true;
  }

  if (cid === 'med_open_symptom' || cid === 'med_followup_modal') {
    const modal = new ModalBuilder()
      .setCustomId('med_modal_symptom_submit')
      .setTitle(cid === 'med_followup_modal' ? 'Medical Follow-Up Question' : 'Symptom & Health Check');
    modal.addComponents(
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId('symptoms')
          .setLabel('What are you experiencing or asking?')
          .setStyle(TextInputStyle.Paragraph)
          .setPlaceholder('e.g. Fever 101F & sore throat for 2 days, dry cough...')
          .setRequired(true)
          .setMaxLength(800)
      ),
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId('context')
          .setLabel('Age / Duration / Current Meds or Conditions')
          .setStyle(TextInputStyle.Short)
          .setPlaceholder('Optional: e.g. 24yo, allergies, diabetic, taking Dolo...')
          .setRequired(false)
          .setMaxLength(300)
      )
    );
    await interaction.showModal(modal);
    return true;
  }

  if (cid === 'med_open_rx') {
    const modal = new ModalBuilder()
      .setCustomId('med_modal_rx_submit')
      .setTitle('Medicine / Lab Values Decoder');
    modal.addComponents(
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId('details')
          .setLabel('Paste medicine name(s) or lab test values')
          .setStyle(TextInputStyle.Paragraph)
          .setPlaceholder('e.g. Hb 10.2, MCV 72, TSH 6.8 OR Augmentin 625 1-0-1 + Pan-D')
          .setRequired(true)
          .setMaxLength(1000)
      ),
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId('question')
          .setLabel('Specific question or patient context')
          .setStyle(TextInputStyle.Short)
          .setPlaceholder('Optional: timing, side effects, food rules, interactions...')
          .setRequired(false)
          .setMaxLength(300)
      )
    );
    await interaction.showModal(modal);
    return true;
  }

  if (interaction.isModalSubmit() && (cid === 'med_modal_symptom_submit' || cid === 'med_modal_rx_submit')) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral }).catch(() => null);
    let combinedPrompt = '';
    if (cid === 'med_modal_symptom_submit') {
      const sym = interaction.fields.getTextInputValue('symptoms')?.trim() || '';
      const ctxInfo = interaction.fields.getTextInputValue('context')?.trim() || '';
      combinedPrompt = ctxInfo ? `${sym} (Patient context: ${ctxInfo})` : sym;
    } else {
      const details = interaction.fields.getTextInputValue('details')?.trim() || '';
      const q = interaction.fields.getTextInputValue('question')?.trim() || '';
      combinedPrompt = `[Medicine / Lab Query]: ${details}${q ? ` — Question: ${q}` : ''}`;
    }

    const aiResult = await runMedicalQuery({
      prompt: combinedPrompt,
      guild: interaction.guild || null,
      member: interaction.member || null,
      user: interaction.user,
      channel: interaction.channel || null,
      client: interaction.client
    });

    if (!aiResult.success) {
      return interaction.editReply({
        ...cv2.warn(`Medical Engine Unavailable | ${WARN_EMOJI}`, aiResult.error || 'Could not generate response right now.'),
        flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral
      }).catch(() => null);
    }

    return interaction.editReply({
      ...buildMedicalResultContainer(interaction.user, combinedPrompt, aiResult, interaction.guild, { includeButtons: false }),
      flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral
    }).catch(() => null);
  }

  return false;
}

export const commands = [
  {
    name: 'medical',
    aliases: ['med', 'healthai', 'doctor', 'august', 'symptom', 'symptoms', 'labreport', 'checkup', 'rxcheck', 'medcheck', 'rx'],
    description: 'August-AI style Medical Companion: symptoms triage, blood/lab report PDF & photo decoder, prescription & drug safety.',
    category: 'utility',
    options: [
      {
        name: 'consult',
        description: 'Ask any medical, symptom, nutrition, or wellness question',
        type: 1,
        options: [
          { name: 'query', description: 'Describe symptoms, vitals, or health question', type: 3, required: true },
          { name: 'attachment', description: 'Optional photo or PDF report', type: 11, required: false }
        ]
      },
      {
        name: 'lab',
        description: 'Interpret blood test / pathology / scan reports (attach PDF or image, or paste values)',
        type: 1,
        options: [
          { name: 'values', description: 'Lab values or notes (optional if attaching report)', type: 3, required: false },
          { name: 'report', description: 'Upload lab report PDF or photo', type: 11, required: false }
        ]
      },
      {
        name: 'rx',
        description: 'Decode prescriptions, tablet strips, dosages, or check drug interactions',
        type: 1,
        options: [
          { name: 'medicine', description: 'Medicine name(s), dosage, or question (optional if attaching photo)', type: 3, required: false },
          { name: 'photo', description: 'Upload prescription or medicine strip photo', type: 11, required: false }
        ]
      },
      {
        name: 'emergency',
        description: 'Instant emergency red-flag symptoms & crisis helpline card',
        type: 1
      }
    ],
    async executePrefix(message, args = []) {
      const sub = String(args[0] || '').toLowerCase().trim();
      if (['emergency', 'redflag', 'redflags', 'er', '911', '112', '108', 'helpline'].includes(sub)) {
        return message.reply(buildMedicalEmergencyCard(message.guild));
      }

      const ownMedia = extractAiAttachments(message);
      const refMsg = (message.reference?.messageId && typeof message.channel?.messages?.fetch === 'function')
        ? (message.channel.messages.cache?.get(message.reference.messageId) || await message.channel.messages.fetch(message.reference.messageId).catch(() => null))
        : null;
      const refMedia = refMsg ? extractAiAttachments(refMsg) : { images: [], documents: [] };
      const images = ownMedia.images.length > 0 ? ownMedia.images : refMedia.images;
      const documents = ownMedia.documents.length > 0 ? ownMedia.documents : refMedia.documents;

      let mode = 'general';
      let queryArgs = args;
      if (['lab', 'labs', 'report', 'blood', 'cbc'].includes(sub) && args.length > 0) {
        mode = 'lab';
        queryArgs = args.slice(1);
      } else if (['rx', 'medicine', 'meds', 'prescription', 'pill', 'tablet'].includes(sub) && args.length > 0) {
        mode = 'rx';
        queryArgs = args.slice(1);
      } else if (['wellness', 'diet', 'nutrition', 'fitness', 'mental'].includes(sub) && args.length > 0) {
        mode = 'wellness';
        queryArgs = args.slice(1);
      }

      const invokedAlias = message.content?.trim().split(/\s+/)[0]?.toLowerCase() || '';
      if (invokedAlias.includes('labreport')) mode = 'lab';
      else if (invokedAlias.includes('rx')) mode = 'rx';

      const rawText = queryArgs.join(' ').trim();
      const hasMedia = images.length > 0 || documents.length > 0;
      if (!rawText && !hasMedia) {
        return message.reply(buildMedicalHubPayload(message.author, message.guild));
      }

      const finalPrompt = buildFocusedMedicalPrompt(mode, rawText, documents.length > 0, images.length > 0);
      const thinkingMsg = await message.reply({
        components: [{ type: 17, components: [{ type: 10, content: `-# ${LOADING_EMOJI} **Athena Medical Companion is reviewing your query...**` }] }],
        flags: MessageFlags.IsComponentsV2
      }).catch(() => null);

      const aiResult = await runMedicalQuery({
        prompt: finalPrompt,
        guild: message.guild || null,
        member: message.member || null,
        user: message.author,
        channel: message.channel || null,
        client: message.client,
        replyText: refMsg ? extractDiscordMessageSummary(refMsg) : '',
        images,
        documents
      });

      if (!aiResult.success) {
        const errPayload = cv2.warn(`Medical Companion Advisory | ${WARN_EMOJI}`, aiResult.error || 'Neural engine timed out. Please try again.');
        if (thinkingMsg) {
          return cv2.edit(thinkingMsg, errPayload).catch(() => message.reply(errPayload));
        }
        return message.reply(errPayload);
      }

      const resultPayload = buildMedicalResultContainer(message.author, rawText || finalPrompt, aiResult, message.guild);
      if (thinkingMsg) {
        try {
          await cv2.edit(thinkingMsg, resultPayload);
          return;
        } catch {
          await thinkingMsg.delete().catch(() => null);
        }
      }
      return message.reply(resultPayload).catch(() => null);
    },

    async executeSlash(interaction) {
      const sub = interaction.options?.getSubcommand?.(false) || 'consult';
      if (sub === 'emergency') {
        return interaction.reply(buildMedicalEmergencyCard(interaction.guild));
      }

      const att =
        interaction.options?.getAttachment?.('attachment') ||
        interaction.options?.getAttachment?.('report') ||
        interaction.options?.getAttachment?.('photo') ||
        null;
      const slashMedia = att ? extractAiAttachments({ attachments: [att] }) : { images: [], documents: [] };

      const rawText = (
        interaction.options?.getString?.('query') ||
        interaction.options?.getString?.('values') ||
        interaction.options?.getString?.('medicine') ||
        ''
      ).trim();

      if (!rawText && slashMedia.images.length === 0 && slashMedia.documents.length === 0) {
        return interaction.reply(buildMedicalHubPayload(interaction.user, interaction.guild));
      }

      await interaction.reply({
        components: [{ type: 17, components: [{ type: 10, content: `-# ${LOADING_EMOJI} **Athena Medical Companion is reviewing your query...**` }] }],
        flags: MessageFlags.IsComponentsV2
      }).catch(async () => {
        await interaction.deferReply().catch(() => null);
      });

      const mode = sub === 'lab' ? 'lab' : (sub === 'rx' ? 'rx' : 'general');
      const finalPrompt = buildFocusedMedicalPrompt(mode, rawText, slashMedia.documents.length > 0, slashMedia.images.length > 0);

      const aiResult = await runMedicalQuery({
        prompt: finalPrompt,
        guild: interaction.guild || null,
        member: interaction.member || null,
        user: interaction.user,
        channel: interaction.channel || null,
        client: interaction.client,
        images: slashMedia.images,
        documents: slashMedia.documents
      });

      if (!aiResult.success) {
        return interaction.editReply(
          cv2.warn(`Medical Companion Advisory | ${WARN_EMOJI}`, aiResult.error || 'Neural engine timed out. Please try again.')
        ).catch(() => null);
      }

      return interaction.editReply(
        buildMedicalResultContainer(interaction.user, rawText || finalPrompt, aiResult, interaction.guild)
      ).catch(() => null);
    }
  }
];

export default commands;
