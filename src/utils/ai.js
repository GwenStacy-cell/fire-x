import { getRandomHeadingGlyph, BULLET_EMOJI, TICK_EMOJI, WRONG_EMOJI, WARN_EMOJI, UPTIME_EMOJI } from './emojis.js';
import nodeFetch from 'node-fetch';
const fetch = (...args) => (typeof globalThis.fetch === 'function' ? globalThis.fetch(...args) : nodeFetch(...args));
import db from '../database.js';
import { getPersonaSystemInstruction } from './personaEngine.js';
import { buildAthenaSelfAwarenessBrief, detectConversationLanguageHint } from './athenaSelfState.js';
import {
  detectMedicalContext,
  buildMedicalClinicalDirective,
  recordMedicalChannelActivity
} from './medicalEngine.js';

/**
 * In-memory response cache to serve repeated static !ask queries with ultra-low latency
 */
const responseCache = new Map();
const CACHE_TTL_MS = 30 * 60 * 1000; // 30 minutes
// Short-lived per-model backoff caches so 404/503 models don't stall live chat on every turn
const geminiModelCooldowns = new Map(); // modelId -> expiresAtMs
const openaiModelCooldowns = new Map(); // modelId -> expiresAtMs
const openaiAccountBlocks = new Map(); // `${chatUrl}|${apiKey}` -> expiresAtMs (billing/auth failures)
let warnedMissingOpenAi = false;
let runtimeAiProviderOverride = null; // null | 'openai' | 'gemini' | 'openrouter'
let runtimeOpenAiModelExplicit = false;
let lastOpenAiAccountError = '';
const LEGACY_OPENAI_MODELS = new Set(['gpt-4o-mini', 'gpt-4o', 'gpt-4.1', 'gpt-4.1-mini']);
const TOP_CHATGPT_MODELS = ['gpt-6.2-sol', 'gpt-6.2-astra', 'gpt-6.1-sol', 'gpt-5.6-sol', 'gpt-5.5', 'gpt-5.4'];

function convertSchemaNodeToOpenAI(node) {
  if (!node || typeof node !== 'object') return node;
  const out = {};
  for (const [k, v] of Object.entries(node)) {
    if (k === 'type' && typeof v === 'string') {
      out.type = v.toLowerCase();
    } else if (k === 'properties' && v && typeof v === 'object') {
      out.properties = {};
      for (const [pk, pv] of Object.entries(v)) {
        out.properties[pk] = convertSchemaNodeToOpenAI(pv);
      }
    } else if (k === 'items' && v && typeof v === 'object') {
      out.items = convertSchemaNodeToOpenAI(v);
    } else {
      out[k] = v;
    }
  }
  return out;
}

export function toOpenAITools(declarations = []) {
  return (declarations || []).map(d => ({
    type: 'function',
    function: {
      name: d.name,
      description: d.description || '',
      parameters: convertSchemaNodeToOpenAI(d.parameters || { type: 'object', properties: {} })
    }
  }));
}

const isUnbackedActionClaim = (txt = '') =>
  /\b(?:moving (?:you |right now|to )|i(?:'ve| have)? (?:moved|pulled|restored)|moved (?:you|the|athena|to|all|everyone|everybody|them|members|back|\w+\s+(?:from|to|back))|restored .* vcs?|order confirmed|i(?:'ve| have)? opened|opened (?:the|your)|i(?:'ve| have)? launched|i(?:'ve| have)? started|started (?:the )?(?:vcdrag|drag|cam|radio|lockdown|emergency|backup|script|command)|running .* command|i(?:'ve| have)? executed|i(?:'ve| have)? (?:set|configured|updated|added|removed|deleted|created|banned|kicked|warned|purged|locked|unlocked|muted|unmuted|deafened|synced|quarantined|timed out|changed|re-?armed|disabled|enabled)|set (?:the )?home ?vc|bound .* home ?vc|re-?armed|armed all|shield.*(?:disabled|enabled|turned off|turned on)|updated (?:the )?(?:db|database|config|prefix)|deleted (?:the )?channel|created (?:the )?(?:role|channel)|muted everyone|quarantined|timed out|synced all|let me (?:check|inspect|send|update|set|fix|test|edit|delete|add|remove|look|fetch|run)|i(?:'ll| will) (?:check|inspect|send|update|set|fix|test|edit|delete|add|remove|run)|sending (?:a )?(?:fresh )?test|panniyaachu|maathiten|maathitten|mathiten|mathitten|move panniten|move panren|set panniten|test panniten|update panniten|poren)\b/i.test(String(txt || ''));

async function runOpenAICompatibleLoop({
  apiUrl,
  apiKey,
  modelId,
  messages,
  tools = null,
  onToolCall = null,
  temperature = 0.55,
  maxTokens = 1200,
  timeoutMs = 16000
}) {
  const openAiTools = Array.isArray(tools) && tools.length > 0 && typeof onToolCall === 'function' ? toOpenAITools(tools) : null;
  const turnMessages = messages.map(m => ({ ...m }));
  const executedActions = [];
  let alreadyReplied = false;
  let enforcedToolRetry = false;
  let omitTemperature = false;
  const isReasoningOrGpt5 = /^(?:gpt-[56]|o[1345]|chatgpt)/i.test(modelId);

  for (let round = 0; round < (openAiTools ? 4 : 1); round++) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
    let res;
    try {
      res = await fetch(apiUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`
        },
        body: JSON.stringify({
          model: modelId,
          messages: turnMessages,
          ...(openAiTools ? { tools: openAiTools, tool_choice: (enforcedToolRetry && executedActions.length === 0) ? 'required' : 'auto' } : {}),
          ...(isReasoningOrGpt5
            ? { max_completion_tokens: maxTokens, ...(omitTemperature ? {} : { temperature }) }
            : { temperature, max_tokens: maxTokens })
        }),
        signal: controller.signal
      });
    } finally {
      clearTimeout(timeoutId);
    }

    if (!res.ok) {
      let errorCode = '';
      let errorMessage = '';
      try {
        const errData = await res.json();
        errorCode = String(errData?.error?.code || errData?.error?.type || '').trim();
        errorMessage = String(errData?.error?.message || '').trim();
      } catch {}
      if (res.status === 400 && !omitTemperature && /temperature/i.test(errorMessage)) {
        omitTemperature = true;
        round--;
        continue;
      }
      return { ok: false, status: res.status, errorCode, errorMessage };
    }

    const data = await res.json();
    const msg = data?.choices?.[0]?.message;
    if (!msg) return { ok: false, status: 500 };

    const toolCalls = Array.isArray(msg.tool_calls) ? msg.tool_calls : [];
    if (openAiTools && toolCalls.length > 0 && round < 3) {
      turnMessages.push({
        role: 'assistant',
        content: msg.content || null,
        tool_calls: toolCalls
      });
      for (const tc of toolCalls) {
        const fnName = tc.function?.name;
        let parsedArgs = {};
        try {
          parsedArgs = tc.function?.arguments ? JSON.parse(tc.function.arguments) : {};
        } catch {
          parsedArgs = {};
        }
        let actionResult = { ok: false, error: 'Action handler failed.' };
        try {
          actionResult = await onToolCall(fnName, parsedArgs);
        } catch (err) {
          actionResult = { ok: false, error: err?.message || 'Action execution threw an error.' };
        }
        if (actionResult?.alreadyReplied) alreadyReplied = true;
        executedActions.push({ name: fnName, args: parsedArgs, result: actionResult });
        if (actionResult?.alreadyReplied && fnName === 'request_enuke') {
          return {
            ok: true,
            text: actionResult.summary || 'Enuke authorization card dispatched.',
            executedActions,
            alreadyReplied: true
          };
        }
        turnMessages.push({
          role: 'tool',
          tool_call_id: tc.id || `call_${round}_${fnName}`,
          content: JSON.stringify(actionResult)
        });
      }
      continue;
    }

    const text = typeof msg.content === 'string' ? msg.content.trim() : '';
    if (openAiTools && !enforcedToolRetry && executedActions.length === 0 && isUnbackedActionClaim(text) && round < 2) {
      enforcedToolRetry = true;
      turnMessages.push({ role: 'assistant', content: text });
      turnMessages.push({
        role: 'user',
        content: `[SYSTEM ENFORCEMENT]: You claimed you executed an action ("${text.slice(0, 140)}") WITHOUT calling any tool! Nothing changed in Discord or the database. Invoke the matching tool RIGHT NOW to execute it, or state honestly if unavailable.`
      });
      continue;
    }
    return {
      ok: Boolean(text || alreadyReplied),
      text: text || (alreadyReplied ? 'Done.' : ''),
      executedActions,
      alreadyReplied
    };
  }
  return { ok: false, status: 500 };
}

/**
 * Rolling conversational memory per channel so Athena remembers chat context like a real friend
 */
const aiChannelMemory = new Map(); // channelId -> [{ role: 'user'|'assistant', authorName, content, timestamp }]
const MAX_CHANNEL_HISTORY = 16;
const MEMORY_TTL_MS = 45 * 60 * 1000; // 45 minutes inactivity reset

export function recordChannelConversationTurn(channelId, role, authorName, content) {
  if (!channelId || !content) return;
  const now = Date.now();
  const prev = (aiChannelMemory.get(channelId) || []).filter(m => now - m.timestamp < MEMORY_TTL_MS);
  prev.push({
    role: role === 'assistant' ? 'assistant' : 'user',
    authorName: String(authorName || (role === 'assistant' ? 'Athena' : 'User')).slice(0, 48),
    content: String(content).slice(0, 1500),
    timestamp: now
  });
  aiChannelMemory.set(channelId, prev.slice(-MAX_CHANNEL_HISTORY));
}

export function extractAiAttachments(msg) {
  if (!msg) return { images: [], documents: [] };
  const images = [];
  const documents = [];
  const seenImg = new Set();
  const seenDoc = new Set();

  const pushImg = (url, contentType = '', name = 'image.png') => {
    const clean = String(url || '').trim();
    if (!clean || !/^https?:\/\//i.test(clean) || seenImg.has(clean)) return;
    seenImg.add(clean);
    images.push({ url: clean, contentType: String(contentType || ''), name: String(name || 'image.png') });
  };

  const pushDoc = (url, contentType = '', name = 'document.pdf', kind = 'pdf') => {
    const clean = String(url || '').trim();
    if (!clean || !/^https?:\/\//i.test(clean) || seenDoc.has(clean)) return;
    seenDoc.add(clean);
    documents.push({ url: clean, contentType: String(contentType || ''), name: String(name || 'document'), kind });
  };

  if (msg.attachments) {
    const list = typeof msg.attachments.values === 'function'
      ? Array.from(msg.attachments.values())
      : (Array.isArray(msg.attachments) ? msg.attachments : []);
    for (const att of list) {
      if (!att) continue;
      if (att.size && att.size > 10 * 1024 * 1024) continue;
      const ctype = String(att.contentType || '').toLowerCase();
      const uStr = String(att.url || att.proxyURL || '');
      const nStr = String(att.name || '');
      if (ctype.startsWith('image/') || /\.(png|jpe?g|webp|gif)(?:[?#]|$)/i.test(uStr) || /\.(png|jpe?g|webp|gif)$/i.test(nStr)) {
        if (images.length < 3) pushImg(uStr, ctype, nStr || 'attachment.png');
      } else if (ctype === 'application/pdf' || /\.pdf(?:[?#]|$)/i.test(uStr) || /\.pdf$/i.test(nStr)) {
        if (documents.length < 2) pushDoc(uStr, 'application/pdf', nStr || 'report.pdf', 'pdf');
      } else if (ctype.startsWith('text/') || ctype === 'application/json' || /\.(txt|csv|tsv|json|md|log)$/i.test(nStr)) {
        if (documents.length < 2) pushDoc(uStr, ctype || 'text/plain', nStr || 'notes.txt', 'text');
      }
    }
  }

  if (images.length === 0 && Array.isArray(msg.embeds) && msg.embeds.length > 0) {
    for (const emb of msg.embeds) {
      const embImg = emb?.image?.url || emb?.thumbnail?.url;
      if (embImg) {
        pushImg(embImg, 'image/png', 'embed.png');
        if (images.length >= 2) break;
      }
    }
  }

  return { images: images.slice(0, 3), documents: documents.slice(0, 2) };
}

export function extractImageAttachments(msg) {
  return extractAiAttachments(msg).images;
}

async function fetchInlineDocuments(docItems = []) {
  if (!Array.isArray(docItems) || docItems.length === 0) return { pdfs: [], texts: [] };
  const pdfs = [];
  const texts = [];
  const tasks = docItems.slice(0, 2).map(async (item) => {
    const url = typeof item === 'string' ? item : item?.url;
    if (!url || !/^https?:\/\//i.test(url)) return null;
    try {
      const controller = new AbortController();
      const tid = setTimeout(() => controller.abort(), 5500);
      const res = await fetch(url, { signal: controller.signal });
      clearTimeout(tid);
      if (!res.ok) return null;
      const buf = Buffer.from(await res.arrayBuffer());
      if (!buf.length || buf.length > 8 * 1024 * 1024) return null;
      const ctype = String(res.headers.get('content-type') || item?.contentType || '').split(';')[0].trim().toLowerCase();
      const name = String(item?.name || 'document');
      if (item?.kind === 'pdf' || ctype === 'application/pdf' || /\.pdf$/i.test(name)) {
        return { kind: 'pdf', name, mimeType: 'application/pdf', data: buf.toString('base64') };
      }
      return { kind: 'text', name, content: buf.toString('utf8').slice(0, 14000) };
    } catch {
      return null;
    }
  });
  const resolved = (await Promise.all(tasks)).filter(Boolean);
  for (const r of resolved) {
    if (r.kind === 'pdf') pdfs.push(r);
    else if (r.kind === 'text' && r.content?.trim()) texts.push(r);
  }
  return { pdfs, texts };
}

async function fetchInlineImages(imageItems = []) {
  if (!Array.isArray(imageItems) || imageItems.length === 0) return [];
  const tasks = imageItems.slice(0, 3).map(async (item) => {
    const url = typeof item === 'string' ? item : item?.url;
    if (!url || !/^https?:\/\//i.test(url)) return null;
    try {
      const controller = new AbortController();
      const tid = setTimeout(() => controller.abort(), 4500);
      const res = await fetch(url, { signal: controller.signal });
      clearTimeout(tid);
      if (!res.ok) return null;
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length === 0 || buf.length > 6 * 1024 * 1024) return null;
      let mime = String(res.headers.get('content-type') || item?.contentType || '').split(';')[0].trim().toLowerCase();
      if (!mime.startsWith('image/')) {
        if (/\.jpe?g(?:[?#]|$)/i.test(url)) mime = 'image/jpeg';
        else if (/\.webp(?:[?#]|$)/i.test(url)) mime = 'image/webp';
        else if (/\.gif(?:[?#]|$)/i.test(url)) mime = 'image/gif';
        else mime = 'image/png';
      }
      return { url, mimeType: mime, data: buf.toString('base64') };
    } catch {
      return null;
    }
  });
  return (await Promise.all(tasks)).filter(Boolean);
}

export function extractDiscordMessageSummary(msg) {
  if (!msg) return '';
  const pieces = [];
  const rawText = String(msg.content || '').trim();
  if (rawText) pieces.push(rawText);

  if (Array.isArray(msg.embeds) && msg.embeds.length > 0) {
    for (const emb of msg.embeds.slice(0, 2)) {
      const eParts = [emb?.title, emb?.description].filter(Boolean);
      if (Array.isArray(emb?.fields) && emb.fields.length > 0) {
        eParts.push(emb.fields.slice(0, 4).map(f => `${f.name}: ${f.value}`).join(' | '));
      }
      if (emb?.footer?.text) eParts.push(emb.footer.text);
      if (eParts.length) pieces.push(`[Embed: ${eParts.join(' — ').replace(/\s+/g, ' ').slice(0, 450)}]`);
    }
  }

  const walkComponents = (nodes, out) => {
    if (!Array.isArray(nodes)) return;
    for (const c of nodes) {
      if (!c) continue;
      if (typeof c.content === 'string' && c.content.trim()) {
        out.push(c.content.trim());
      }
      if (typeof c.label === 'string' && c.label.trim()) {
        out.push(`[Button: ${c.label.trim()}]`);
      }
      if (typeof c.placeholder === 'string' && c.placeholder.trim()) {
        out.push(`[Menu: ${c.placeholder.trim()}]`);
      }
      if (Array.isArray(c.components)) {
        walkComponents(c.components, out);
      }
    }
  };
  if (Array.isArray(msg.components) && msg.components.length > 0) {
    const cv2Texts = [];
    walkComponents(msg.components, cv2Texts);
    const cardSummary = cv2Texts.join(' | ').replace(/\s+/g, ' ').trim();
    if (cardSummary) pieces.push(`[Card: ${cardSummary.slice(0, 500)}]`);
  }

  if (msg.stickers?.size) {
    pieces.push(Array.from(msg.stickers.values()).map(s => `[Sticker "${s.name}" ID=${s.id}]`).join(' '));
  }
  if (msg.attachments?.size) {
    pieces.push(Array.from(msg.attachments.values()).slice(0, 3).map(a => `[File: ${a.name || 'attachment'}]`).join(' '));
  }

  return pieces.join(' ').trim().slice(0, 1200);
}

export async function getChannelConversationHistory(channel, currentMessageId = null, clientUserId = null) {
  if (!channel?.id) return [];
  const now = Date.now();
  let mem = (aiChannelMemory.get(channel.id) || []).filter(m => now - m.timestamp < MEMORY_TTL_MS);

  // If memory is cold (e.g. after bot restart), bootstrap seamlessly from recent Discord messages
  if (mem.length === 0 && typeof channel.messages?.fetch === 'function') {
    try {
      const fetched = await channel.messages.fetch({ limit: 8 });
      const ordered = Array.from(fetched.values())
        .filter(m => m.id !== currentMessageId)
        .map(m => ({ m, text: extractDiscordMessageSummary(m) }))
        .filter(x => x.text.length > 0)
        .sort((a, b) => a.m.createdTimestamp - b.m.createdTimestamp)
        .slice(-8);
      mem = ordered.map(({ m, text }) => {
        const isSelf = clientUserId && m.author?.id === clientUserId;
        const name = m.member?.displayName || m.author?.globalName || m.author?.username || 'User';
        return {
          role: isSelf ? 'assistant' : 'user',
          authorName: isSelf ? 'Athena' : name,
          content: text.slice(0, 1000),
          timestamp: m.createdTimestamp || now
        };
      });
      if (mem.length > 0) aiChannelMemory.set(channel.id, mem);
    } catch { /* ignore */ }
  }
  return mem;
}

export function clearChannelConversationHistory(channelId) {
  if (channelId) aiChannelMemory.delete(channelId);
}

/**
 * Formats natural conversational responses without forcing ugly "-#" tiny grey wrappers,
 * while strictly keeping AGENTS compliance (no native unicode emojis, no raw <@id>/<#id>).
 * Preserves native Tamil Unicode cleanly when allowTamilScript=true, and strips stray
 * non-Latin Unicode in English/Tanglish modes so half-script glitches never leak.
 */
export function formatConversationalReply(rawText, guild = null, options = {}) {
  if (!rawText) return '';
  const allowTamilScript = Boolean(options?.allowTamilScript);
  const allowIds = Boolean(options?.allowIds);
  let text = sanitizeNativeEmojis(rawText);
  // Strip accidental thinking-trace / speaker prefix labels if any model leaked them
  text = text.replace(/^(?:Drafting Response|Thinking Process|Athena|\[Athena\]):\s*/i, '');
  if (allowTamilScript) {
    // Allow Tamil block (\u0B80-\u0BFF); strip unrelated non-Latin scripts
    text = text.replace(/[\u0900-\u0B7F\u0C00-\u0DFF\u0600-\u06FF\u4E00-\u9FFF]+/g, '');
  } else {
    // Enforce Latin/English letters only for English & Tanglish
    text = text.replace(/[\u0900-\u0DFF\u0600-\u06FF\u4E00-\u9FFF]+/g, '');
  }
  // Strip accidental raw user/channel ID mentions first
  text = text.replace(/<@!?(\d{15,22})>/g, (_m, uid) => {
    const mbr = guild?.members?.cache?.get(uid);
    return mbr ? (mbr.displayName || mbr.user?.username || 'user') : 'you';
  });
  text = text.replace(/<#(\d{15,22})>/g, (_m, cid) => {
    const ch = guild?.channels?.cache?.get(cid);
    return ch ? `#${ch.name}` : `#channel`;
  });
  // Clean accidental parenthetical user/entity snowflake leaks & stray `@/` artifacts in casual replies
  if (!allowIds) {
    text = text.replace(/\s*\(\s*`?\d{17,20}`?\s*\)/g, '');
  }
  text = text
    .replace(/`?@\/\s+/g, '')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/ +([,.!?;:])/g, '$1');
  // Trim trailing cutoff bold markers cleanly
  const boldCount = (text.match(/\*\*/g) || []).length;
  if (boldCount % 2 !== 0) text += '**';
  return text.replace(/\n{3,}/g, '\n\n').trim();
}

export function splitConversationalChunks(text, maxLen = 1950) {
  const clean = String(text || '').trim();
  if (!clean) return [];
  if (clean.length <= maxLen) return [clean];
  const chunks = [];
  let rest = clean;
  while (rest.length > maxLen) {
    let idx = rest.lastIndexOf('\n\n', maxLen);
    if (idx < maxLen * 0.5) idx = rest.lastIndexOf('\n', maxLen);
    if (idx < maxLen * 0.5) idx = rest.lastIndexOf('. ', maxLen);
    if (idx < maxLen * 0.4) idx = maxLen;
    else if (rest[idx] === '.') idx += 1;
    chunks.push(rest.slice(0, idx).trim());
    rest = rest.slice(idx).trim();
  }
  if (rest) chunks.push(rest);
  return chunks;
}

/**
 * Strips Discord native emojis from text and ensures 2026 factual ground truth
 */
export function sanitizeNativeEmojis(text) {
  if (!text) return '';
  // Strip common native unicode emoji ranges while preserving custom discord emojis (<:name:id>, <a:name:id>)
  let cleaned = text.replace(/[\u{1F300}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{1FA70}-\u{1FAFF}]/gu, '');
  
  // Real-world ground truth guard: Never allow outdated claims that Stalin is current CM
  if (/m\.?\s*k\.?\s*stalin.*?(current|incumbent|serving as)\s+chief\s+minister/i.test(cleaned) ||
      /(current|incumbent)\s+chief\s+minister.*?m\.?\s*k\.?\s*stalin/i.test(cleaned)) {
    cleaned =
      '**Thalapathy Vijay** (Tamilaga Vettri Kazhagam \u2014 TVK) is the current Chief Minister of Tamil Nadu.\n' +
      '**M. K. Stalin** (DMK) is the former Chief Minister.';
  }

  return cleaned.trim();
}

/**
 * Transforms AI raw output into 100% Discord grey font (-#) with bold-underlined highlights (-# **__...__**),
 * removes all ugly dashed/equal dividers (----- / =====), and fixes truncated cut-off endings.
 */
export function formatAIToGreyMarkdown(rawText) {
  if (!rawText) return '';
  let text = sanitizeNativeEmojis(rawText);

  // 1. Remove all horizontal rules, dashed underlines, and equal-sign decorations (e.g. '=====', '-----', '---')
  text = text.replace(/^[ \t]*[=\-_*~]{3,}[ \t]*$/gm, '');

  // 2. Fix truncated / cut-off endings (e.g. '**Thal' at the end of the text)
  text = text.replace(/\*\*Thal(apathy(\s+Vijay)?)?$/i, '**Thalapathy Vijay**.');
  text = text.replace(/\bThal$/i, 'Thalapathy Vijay.');
  
  // If ending with unfinished unclosed bold at end of string, close it cleanly
  const boldMatches = text.match(/\*\*/g);
  if (boldMatches && boldMatches.length % 2 !== 0) {
    text += '**';
  }

  // 3. Process line by line into grey font (-#) with grey bold underline (-# **__...__**)
  const lines = text.split('\n');
  const formatted = [];

  for (let line of lines) {
    let trimmed = line.trim();
    if (!trimmed) {
      formatted.push('');
      continue;
    }

    // Skip any leftover pure dash/symbol line
    if (/^[=\-_*~]{2,}$/.test(trimmed)) {
      continue;
    }

    let isBullet = false;
    let numberPrefix = '';

    // Check if numbered list (e.g. "1. ", "2) ")
    const numMatch = trimmed.match(/^(\d+[\.\)])\s+/);
    if (numMatch) {
      numberPrefix = numMatch[1];
      trimmed = trimmed.slice(numMatch[0].length).trim();
    }

    // Aggressively clean out nested/repeated combinations of "-#", "•", "*", "-", ">" without stripping bold **
    let prev;
    do {
      prev = trimmed;
      if (/^(?:[-•]|\*(?!\*))\s+/i.test(trimmed)) isBullet = true;
      trimmed = trimmed.replace(/^(?:-#\s*|(?:[-•>]|\*(?!\*))\s*)+/i, '').trim();
    } while (trimmed !== prev);

    if (!trimmed) continue;

    // Balance backticks on the line to prevent broken markdown tags
    const backticks = (trimmed.match(/`/g) || []).length;
    if (backticks % 2 !== 0) {
      if (trimmed.endsWith('`')) trimmed = trimmed.slice(0, -1);
      else if (trimmed.startsWith('`')) trimmed = trimmed.slice(1);
      else trimmed += '`';
    }

    // Check if line was a heading: # Heading, ## Heading, ### Heading
    const headingMatch = trimmed.match(/^#{1,4}\s+(.+)$/);
    if (headingMatch) {
      const title = headingMatch[1].replace(/^\*\*|\*\*$/g, '').replace(/^__|\__$/g, '').trim();
      formatted.push(`-# **__${title}__**`);
      continue;
    }

    // Check if line was already a bold/underlined heading
    const boldUnderlineMatch = trimmed.match(/^\*\*__([^_]+)__\*\*:?$/) || trimmed.match(/^__([^_]+)__:?$/);
    if (boldUnderlineMatch) {
      const title = boldUnderlineMatch[1].trim();
      formatted.push(`-# **__${title}__**`);
      continue;
    }

    // If line starts with bold title like **Title**: -> **__Title:__**
    if (/^\*\*([^*]+)\*\*:\s*/.test(trimmed)) {
      trimmed = trimmed.replace(/^\*\*([^*]+)\*\*:\s*/, '**__$1:__** ');
    } else if (/^[A-Z][A-Za-z0-9\s\(\)\/\-]{3,50}:$/.test(trimmed)) {
      const cleanTitle = trimmed.replace(/:$/, '');
      formatted.push(`-# **__${cleanTitle}:__**`);
      continue;
    }

    // Enforce grey bold underlined highlight formatting for all bold phrases in Discord
    trimmed = trimmed
      .replace(/__\*\*([^*_]+)\*\*__/g, '**__$1__**')
      .replace(/\*\*(?!__)(.*?)(?<!__)\*\*/g, '**__$1__**');

    if (numberPrefix) {
      formatted.push(`-# **__${numberPrefix}__** ${trimmed}`);
    } else if (isBullet) {
      formatted.push(`-# • ${trimmed}`);
    } else {
      formatted.push(`-# ${trimmed}`);
    }
  }

  // Remove dangling teaser phrases at the end that were cut off mid-thought
  while (formatted.length > 0) {
    const last = formatted[formatted.length - 1].trim();
    if (!last) {
      formatted.pop();
      continue;
    }
    if (/(?:following code|as follows|contains the|following implementation|code:?|is:?)$/i.test(last.replace(/[-#*_`]/g, '').trim())) {
      formatted.pop();
    } else {
      break;
    }
  }

  // Collapse multiple consecutive blank lines into one and return
  return formatted.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * Authoritative ground-truth knowledge base for current (2026) reality
 */
const GROUND_TRUTH_FACTS = [
  {
    regex: /(who('s|\s+is|\s+are)?\s+the\s+)?(main\s+)?opposition\s+part(y|ies)\s+(in|of)\s+(tn|tamil\s*nadu)/i,
    answer:
      '-# **__Main Opposition Parties in Tamil Nadu (2026)__**\n\n' +
      '-# • **__Dravida Munnetra Kazhagam (DMK):__** Primary opposition party in the Legislative Assembly, led by former Chief Minister M. K. Stalin.\n' +
      '-# • **__All India Anna Dravida Munnetra Kazhagam (AIADMK):__** Major opposition party led by Edappadi K. Palaniswami (EPS).\n\n' +
      '-# **__Incumbent Ruling Government:__**\n' +
      '-# • **__Tamilaga Vettri Kazhagam (TVK):__** Ruling party led by Chief Minister **__Thalapathy Vijay__**.'
  },
  {
    regex: /(who('s|\s+is|\s+was)?\s+the\s+)?former\s+(cm|chief\s+minister)\s+(of\s+)?(tn|tamil\s*nadu)/i,
    answer:
      '-# **__Former Chief Minister of Tamil Nadu__**\n' +
      '-# • **__M. K. Stalin:__** Leader and President of the DMK. He previously served as Chief Minister of Tamil Nadu from 2021 until 2026.'
  },
  {
    regex: /(who('s|\s+is|\s+was)?\s+the\s+)?(current\s+)?(cm|chief\s+minister)\s+(of\s+)?(tn|tamil\s*nadu)/i,
    answer:
      '-# **__Chief Minister of Tamil Nadu (2026)__**\n' +
      '-# • **__Thalapathy Vijay:__** Current and incumbent Chief Minister of Tamil Nadu, leading the **__Tamilaga Vettri Kazhagam (TVK)__** government.\n' +
      '-# • **__M. K. Stalin:__** Former Chief Minister (DMK).'
  },
  {
    regex: /who\s+(is|was)\s+(mk\s+|m\.k\.\s*)?stalin/i,
    answer:
      '-# **__M. K. Stalin Profile__**\n' +
      '-# • Former Chief Minister of Tamil Nadu (2021\u20132026) and current President of the Dravida Munnetra Kazhagam (DMK).'
  },
  {
    regex: /who\s+is\s+(thalapathy\s+)?vijay/i,
    answer:
      '-# **__Thalapathy Vijay Profile__**\n' +
      '-# • Current Chief Minister of Tamil Nadu (incumbent, 2026) and founder/president of the **__Tamilaga Vettri Kazhagam (TVK)__**.'
  }
];

/**
 * Checks for direct matches in the authoritative ground-truth knowledge base
 */
function matchGroundTruth(prompt) {
  const normalized = (prompt || '').trim().toLowerCase();
  for (const entry of GROUND_TRUTH_FACTS) {
    if (entry.regex.test(normalized)) {
      return entry.answer;
    }
  }
  return null;
}

const DISCORD_ACTION_TOOL_RE = /(?:^|\s)[!/][a-z]|\b(?:move|pull|drag|vcdrag|disconnect|join|leave|vc|voice|homevc|channel|channels|category|role|roles|ban|unban|kick|mute|unmute|deafen|undeafen|timeout|untimeout|warn|purge|clear|lock|unlock|slowmode|nick|nickname|rename|create|delete|remove|add|set|bind|unbind|enable|disable|arm|disarm|turn\s+(?:on|off)|switch|toggle|change|update|configure|setup|reset|restore|backup|test|resend|emoji|emojis|ordinal|ordinals|nameformat|format|shield|shields|antinuke|anti-?nuke|security|automod|antilink|antiinvite|antispam|honeypot|raid|lockdown|defcon|modmode|quarantine|unquarantine|serverlogs|serverlog|logs|welcome|farewell|goodbye|greeting|greet|announce|announcement|aiannounce|csay|saycv2|sayc|containersay|say|edit|modify|replace|swap|pin|unpin|message|msg|footer|author|banner|thumbnail|thumb|embed|container|sticky|unsticky|autonick|autorole|autoreact|vanity|accent|persona|suppress|unsuppress|voicesuppress|ignore|unignore|jtc|ticket|verify|reaction|rr|prefix|enuke|nuke|play|skip|stop|tts|ttslock|ttsunlock|run|execute|command|cmd|whitelist|botwhitelist|wl|bw|extraowner|server\s+(?:name|desc|description|profile)|pannu|panni|panna|pannunga|panu|pana|pani|panitu|maathu|maathunga|maathi|maathiru|mathu|mathi|mathiten|perusa|varala|varla|thappa|sonen|sonnen|olunga|vaiko|veiko|vechidu|vachiru|vechiten|podu|pottu|potru|potturu|anuppu|anuppunga|edu|kudu|thooku|azhi|azhichu|neekku|thudai|kondu\s+po|ezhu|varaverpu|pirivu|arivippu|seithi|idha|adha)\b/i;
const COMPLEX_REASONING_RE = /\b(?:code|script|debug|bug|error|exception|stack|sql|regex|algorithm|complexity|math|solve|calculate|derive|proof|equation|integral|compare|difference|architecture|design|plan|strategy|pros\s+and\s+cons|step[- ]by[- ]step|analyze|analyse|audit|benchmark|optimize|optimise|write\s+a\s+(?:function|program|class|script|essay|report))\b|```/i;
const NON_WEATHER_CITY_RE = /^(?:discord|server|bot|here|this|that|my|your|our|it|now|today|vc|channel|room|ban|mute|role|voice|kick|timeout)$/i;

const TOOL_GROUP_RULES = [
  { re: /\b(?:welcome|leave|farewell|goodbye|greeting|greet|varaverpu|pirivu|footer|author|avatarpos|nameformat|ordinal|ordinals|emoji|emojis|user_link|nick_link|varala|varla|test)\b/i, names: ['welcome_leave_manage'] },
  { re: /\b(?:announce|announcement|aiannounce|csay|saycv2|sayc|containersay|say|arivippu|seithi|broadcast|publish)\b/i, names: ['announcement_manage', 'message_manage'] },
  { re: /\b(?:edit|modify|replace|swap|delete|remove|pin|unpin|message|msg|azhi|azhichu|neekku|thudai|idha|adha|purge)\b/i, names: ['message_manage', 'announcement_manage'] },
  { re: /\b(?:sticky|unsticky|autonick|autorole|autoreact|vanity|serverlogs|serverlog|logs|accent|persona|prefix|suppress|unsuppress|voicesuppress|whitelist|botwhitelist|wl|bw|ignore|unignore|nick|nickname|server\s+(?:name|desc|description|profile))\b/i, names: ['server_automation_manage'] },
  { re: /\b(?:vc|voice|move|pull|drag|vcdrag|mute|unmute|deafen|undeafen|disconnect|homevc|kondu\s+po)\b/i, names: ['voice_control', 'server_config_action'] },
  { re: /\b(?:ban|unban|kick|timeout|untimeout|warn|purge|quarantine|unquarantine)\b/i, names: ['moderate_member'] },
  { re: /\b(?:channel|channels|category|categories|perm|permission|permissions|sync|slowmode|lock|unlock|hide|unhide|rename)\b/i, names: ['server_channel_manage'] },
  { re: /\b(?:role|roles|reaction|rr|rrsetup)\b/i, names: ['server_role_manage', 'reaction_role_setup'] },
  { re: /\b(?:shield|shields|antinuke|anti-?nuke|security|automod|antilink|antiinvite|antispam|lockdown|vcprotect|moveprotect|extraowner|homevc|punishment|threshold)\b/i, names: ['server_config_action'] },
  { re: /\b(?:enuke|emergencynuke|wipe\s+server)\b/i, names: ['request_enuke'] }
];

export function selectRelevantTools(tools = [], prompt = '', replyText = '', history = []) {
  if (!Array.isArray(tools) || tools.length <= 4) return tools;
  const recent = Array.isArray(history) ? history.slice(-2).map(h => h.content || '').join(' ') : '';
  const combined = [prompt, replyText, recent].filter(Boolean).join(' ');
  // Prevent phrases like "welcome msg" / "leave msg" from falsely pulling message_manage/announcement_manage
  const cleanedForGenericMsg = combined.replace(/\b(?:welcome|leave|farewell|goodbye|greeting|greet|varaverpu|pirivu)\s+(?:msg|message)\b/gi, '');
  const chosen = new Set();
  for (const rule of TOOL_GROUP_RULES) {
    const targetText = rule.names[0] === 'message_manage' ? cleanedForGenericMsg : combined;
    if (rule.re.test(targetText)) {
      for (const n of rule.names) chosen.add(n);
    }
  }
  if (chosen.size === 0) return tools;
  // Always include universal command bridge as safety fallback
  chosen.add('run_athena_command');
  const filtered = tools.filter(t => chosen.has(t.name));
  return filtered.length > 0 ? filtered : tools;
}

export function needsDiscordActionTools(prompt = '', replyText = '', history = []) {
  const combined = [prompt, replyText].filter(Boolean).join(' ').trim();
  if (!combined) return false;
  if (DISCORD_ACTION_TOOL_RE.test(combined)) return true;
  // Keep tools attached for brief follow-ups immediately after an explicit action/tool turn
  const wordCount = String(prompt || '').trim().split(/\s+/).filter(Boolean).length;
  if (wordCount <= 5 && Array.isArray(history) && history.length > 0) {
    const lastTwo = history.slice(-2).map(h => h.content || '').join(' ');
    if (DISCORD_ACTION_TOOL_RE.test(lastTwo) && /\b(?:yes|yep|yeah|ok|okay|do it|go ahead|sure|confirm|no|cancel|that one|same|again|resend|check|try|failed|seri|sari|aama|pannu|panu|podu|maathu|mathu|anuppu|varala|varla|thappa|olunga|illa|ila)\b/i.test(combined)) {
      return true;
    }
  }
  return false;
}

/**
 * Resolves live real-time meteorological sensor feeds for any city globally
 */
export async function fetchLiveWeatherTelemetry(query) {
  try {
    const isWeather = /(?:weather|wheather|temperature|climate|forecast|humidity)\b|\btemp\b(?!\s+(?:vc|channel|room|ban|mute|role|voice|kick|timeout|msg|message))/i.test(query);
    if (!isWeather) return null;

    const match = query.match(/(?:weather|wheather|temp|temperature|climate|forecast|rain)\s+(?:now\s+|current\s+|today\s+)?(?:in|at|for|of)\s+([a-zA-Z\s]+)/i) ||
                  query.match(/(?:weather|wheather|temperature|climate|forecast)\s+([a-zA-Z\s]+)/i);
    const city = match ? match[1].trim().replace(/[?.!]+$/, '') : null;
    if (!city || city.length < 2 || NON_WEATHER_CITY_RE.test(city)) return null;

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 1800);
    let res;
    try {
      res = await fetch(`https://wttr.in/${encodeURIComponent(city)}?format=j1`, {
        headers: { 'User-Agent': 'curl/7.68.0' },
        signal: controller.signal
      });
    } finally {
      clearTimeout(timeoutId);
    }

    if (!res.ok) return null;
    const data = await res.json();
    const cur = data.current_condition?.[0];
    if (!cur) return null;
    const area = data.nearest_area?.[0];
    const locName = `${area?.areaName?.[0]?.value || city}, ${area?.region?.[0]?.value || ''}, ${area?.country?.[0]?.value || ''}`.replace(/,\s*,/g, ',');
    return {
      location: locName,
      tempC: cur.temp_C,
      tempF: cur.temp_F,
      feelsLikeC: cur.FeelsLikeC,
      condition: cur.weatherDesc?.[0]?.value || 'Clear',
      humidity: cur.humidity,
      windSpeedKmph: cur.windspeedKmph,
      windDir: cur.winddir16Point,
      uvIndex: cur.uvIndex,
      visibilityKm: cur.visibility
    };
  } catch (e) {
    return null;
  }
}

/**
 * Generates an intelligent AI response for the Athena Prime Neural Engine
 */
export async function generateAIResponse(prompt, context = {}) {
  const startTime = Date.now();
  const cleanPrompt = (prompt || '').trim();
  if (!cleanPrompt) {
    return { success: false, error: 'Empty prompt provided.' };
  }

  const isConversational = Boolean(context.conversational);
  const rawImages = Array.isArray(context.images) ? context.images.slice(0, 3) : [];
  const rawDocuments = Array.isArray(context.documents) ? context.documents.slice(0, 2) : [];
  const guildId = context.guildId || context.guild?.id || null;
  const personaKey = context.personaOverride || (guildId ? db.getGuildPersona?.(guildId) : 'default');
  const historyListPre = Array.isArray(context.history) ? context.history.slice(-14) : [];
  const medicalAssessment = context.medicalMode === false
    ? { isMedical: false, category: 'general', hasRedFlag: false, selfHarm: false }
    : detectMedicalContext(cleanPrompt, {
        personaKey,
        explicitMedical: Boolean(context.medicalMode),
        channelId: context.channel?.id || context.channelId || context.user?.id || null,
        history: historyListPre,
        replyText: context.replyText || '',
        attachments: [...rawImages, ...rawDocuments]
      });
  const isMedicalMode = Boolean(medicalAssessment.isMedical);

  const bypassCache = Boolean(isConversational || isMedicalMode || rawImages.length > 0 || rawDocuments.length > 0 || context.forceFresh || historyListPre.length > 0);
  const cacheKey = (context.raw ? 'raw:' : '') + (context.customSystem ? 'sys:' : '') + (guildId || '0') + ':' + cleanPrompt.toLowerCase();

  if (!bypassCache) {
    const cached = responseCache.get(cacheKey);
    if (cached && Date.now() - cached.timestamp < CACHE_TTL_MS) {
      return {
        success: true,
        text: cached.text,
        model: cached.model,
        latencyMs: Math.max(15, Date.now() - startTime)
      };
    }

    // Tier 0: Direct Authoritative Ground-Truth Match for direct static !ask queries
    const directMatch = matchGroundTruth(cleanPrompt);
    if (directMatch) {
      const latencyMs = Math.max(24, Date.now() - startTime);
      const formattedMatch = formatAIToGreyMarkdown(directMatch);
      responseCache.set(cacheKey, { text: formattedMatch, model: 'Athena Neural', timestamp: Date.now() });
      return {
        success: true,
        text: formattedMatch,
        model: 'Athena Neural',
        latencyMs
      };
    }
  }

  // Normalize multi-turn history (tighter window for casual chat cuts input tokens & speeds up TTFT)
  const historyList = Array.isArray(context.history)
    ? context.history.slice(isConversational && !isMedicalMode ? -10 : -14)
    : [];

  // Run independent pre-LLM lookups in parallel (weather, image search, self-state brief, docs, inline images)
  const imageMatch = cleanPrompt.match(/(?:show|give|send|find|get|fetch|display|provide)?\s*(?:me\s+)?(?:a\s+|an\s+)?(?:picture|photo|image|pic|img)\s+(?:of\s+)?(.+)/i);
  const imgQuery = (imageMatch && !cleanPrompt.toLowerCase().includes('generate') && !cleanPrompt.toLowerCase().includes('draw'))
    ? imageMatch[1].trim().replace(/[?.!]+$/, '')
    : '';
  const shouldCompactBrief = Boolean(isConversational && !isMedicalMode);

  const [liveWeather, imgResults, resolvedSelfContext, docPayload, inlineImages] = await Promise.all([
    fetchLiveWeatherTelemetry(cleanPrompt).catch(() => null),
    imgQuery.length >= 2
      ? import('./imageSearch.js').then(m => m.searchWebImages(imgQuery, 5)).catch(() => null)
      : Promise.resolve(null),
    context.selfContext
      ? Promise.resolve(context.selfContext)
      : ((context.guild || context.guildId || context.client)
          ? buildAthenaSelfAwarenessBrief({
              guild: context.guild || null,
              member: context.member || null,
              user: context.user || null,
              channel: context.channel || null,
              client: context.client || context.guild?.client || null,
              prompt: cleanPrompt,
              history: historyList,
              replyText: context.replyText || '',
              compact: shouldCompactBrief
            }).catch(() => '')
          : Promise.resolve('')),
    rawDocuments.length > 0 ? fetchInlineDocuments(rawDocuments) : Promise.resolve({ pdfs: [], texts: [] }),
    rawImages.length > 0 ? fetchInlineImages(rawImages) : Promise.resolve([])
  ]);

  let activePrompt = cleanPrompt;
  if (liveWeather) {
    activePrompt += `\n\n[Live Meteorological Sensor Telemetry (Current Verified Ground Truth)]: Location: ${liveWeather.location} | Temperature: ${liveWeather.tempC}°C (${liveWeather.tempF}°F) | Feels Like: ${liveWeather.feelsLikeC}°C | Condition: ${liveWeather.condition} | Humidity: ${liveWeather.humidity}% | Wind: ${liveWeather.windSpeedKmph} km/h ${liveWeather.windDir} | Visibility: ${liveWeather.visibilityKm} km. Answer naturally using this live telemetry.`;
  }

  let liveImageUrl = null;
  if (imgResults && imgResults.length > 0) {
    liveImageUrl = imgResults[0].image;
    activePrompt += `\n\n[Live Web Picture Retrieved]: Query: "${imgQuery}" | Title: "${imgResults[0].title}" | URL: ${liveImageUrl}. Confirm you found the image and describe it briefly.`;
  }

  const selfContext = resolvedSelfContext || '';
  const languageHint = context.languageHint || detectConversationLanguageHint(cleanPrompt, historyList);
  const medicalDirective = isMedicalMode
    ? buildMedicalClinicalDirective({
        hasRedFlag: medicalAssessment.hasRedFlag,
        selfHarm: medicalAssessment.selfHarm,
        category: medicalAssessment.category,
        conversational: isConversational
      })
    : '';
  if (isMedicalMode) {
    recordMedicalChannelActivity(context.channel?.id || context.channelId || context.user?.id || null);
  }
  const systemInstructions = context.customSystem || getPersonaSystemInstruction(guildId, {
    personaOverride: context.personaOverride,
    conversational: isConversational,
    languageHint,
    selfContext,
    medicalMode: isMedicalMode,
    medicalDirective
  });

  const formatOutput = (raw) => {
    if (context.raw) return raw.trim();
    if (isConversational) {
      return formatConversationalReply(raw, context.guild || null, {
        allowTamilScript: languageHint === 'tamil',
        allowIds: /\b(?:id|userid|user id|channel id|role id|vc id|vcid|snowflake|created)\b/i.test(cleanPrompt)
      });
    }
    return formatAIToGreyMarkdown(raw.trim());
  };
  const speakerLabel = context.speakerName || context.userTag || 'User';
  const replyPrefix = context.replyText ? `[Replying to: "${String(context.replyText).slice(0, 400)}"] ` : '';

  const docTextNotes = docPayload.texts.map(d => `\n\n[Attached File: ${d.name}]\n${d.content}`).join('');
  const currentUserTurnText = isConversational && speakerLabel
    ? `[${speakerLabel}]: ${replyPrefix}${activePrompt}${docTextNotes}`
    : `${replyPrefix}${activePrompt}${docTextNotes}`;

  const openAiMessages = [
    { role: 'system', content: systemInstructions },
    ...historyList.map(h => ({
      role: h.role === 'assistant' ? 'assistant' : 'user',
      content: h.role === 'assistant' ? h.content : `[${h.authorName || 'User'}]: ${h.content}`
    })),
    { role: 'user', content: currentUserTurnText }
  ];

  const openAiVisionMessages = inlineImages.length > 0
    ? [
        ...openAiMessages.slice(0, -1),
        {
          role: 'user',
          content: [
            { type: 'text', text: currentUserTurnText },
            ...inlineImages.map(img => ({
              type: 'image_url',
              image_url: { url: `data:${img.mimeType};base64,${img.data}` }
            }))
          ]
        }
      ]
    : openAiMessages;

  // Build alternating Gemini contents array cleanly
  const geminiContents = [];
  for (const h of historyList) {
    const gRole = h.role === 'assistant' ? 'model' : 'user';
    const gText = h.role === 'assistant' ? h.content : `[${h.authorName || 'User'}]: ${h.content}`;
    if (geminiContents.length > 0 && geminiContents[geminiContents.length - 1].role === gRole) {
      geminiContents[geminiContents.length - 1].parts[0].text += `\n${gText}`;
    } else {
      geminiContents.push({ role: gRole, parts: [{ text: gText }] });
    }
  }
  const currentGeminiParts = [{ text: currentUserTurnText }];
  for (const img of inlineImages) {
    currentGeminiParts.push({ inlineData: { mimeType: img.mimeType, data: img.data } });
  }
  for (const pdf of docPayload.pdfs) {
    currentGeminiParts.push({ inlineData: { mimeType: pdf.mimeType, data: pdf.data } });
  }
  if (geminiContents.length > 0 && geminiContents[geminiContents.length - 1].role === 'user') {
    geminiContents[geminiContents.length - 1].parts[0].text += `\n${currentUserTurnText}`;
    for (const img of inlineImages) {
      geminiContents[geminiContents.length - 1].parts.push({ inlineData: { mimeType: img.mimeType, data: img.data } });
    }
    for (const pdf of docPayload.pdfs) {
      geminiContents[geminiContents.length - 1].parts.push({ inlineData: { mimeType: pdf.mimeType, data: pdf.data } });
    }
  } else {
    geminiContents.push({ role: 'user', parts: currentGeminiParts });
  }

  const hasPdfAttachments = docPayload.pdfs.length > 0;
  const wantsActionTools = needsDiscordActionTools(cleanPrompt, context.replyText || '', historyList);
  const isComplexReasoning = COMPLEX_REASONING_RE.test(cleanPrompt);
  const activeTools = (Array.isArray(context.tools) && context.tools.length > 0 && (isConversational ? wantsActionTools : (!isMedicalMode || wantsActionTools)))
    ? selectRelevantTools(context.tools, cleanPrompt, context.replyText || '', historyList)
    : undefined;
  const isFastCasualTurn = Boolean(isConversational && !isMedicalMode && !hasPdfAttachments && !activeTools?.length && !isComplexReasoning && inlineImages.length === 0);
  const effectiveTemperature = isMedicalMode ? 0.3 : (isConversational ? 0.55 : 0.65);
  const effectiveMaxTokens = isMedicalMode ? (isConversational ? 1800 : 2800) : (isFastCasualTurn ? 650 : (isConversational ? 900 : 2500));

  // Tier 1: ChatGPT / OpenAI Primary Engine (active whenever OPENAI_API_KEY is configured and no raw PDF requires Gemini inlineData)
  const openaiKey = process.env.OPENAI_API_KEY?.trim();
  if (openaiKey && !hasPdfAttachments && runtimeAiProviderOverride !== 'gemini' && runtimeAiProviderOverride !== 'openrouter') {
    const baseUrl = (process.env.OPENAI_BASE_URL?.trim() || 'https://api.openai.com/v1').replace(/\/+$/, '');
    const chatUrl = baseUrl.endsWith('/chat/completions') ? baseUrl : `${baseUrl}/chat/completions`;
    const accountKey = `${chatUrl}|${openaiKey}`;
    const blockedUntil = openaiAccountBlocks.get(accountKey) || 0;
    if (blockedUntil > Date.now()) {
      // Account billing/auth cooldown active for this key; skip directly to fallback engines without stalling
    } else {
      const userOpenAiModel = process.env.OPENAI_MODEL?.trim();
      const useUserFirst = Boolean(
        userOpenAiModel && (runtimeOpenAiModelExplicit || !LEGACY_OPENAI_MODELS.has(userOpenAiModel.toLowerCase()))
      );
      const openAiCandidates = [
        ...(useUserFirst ? [userOpenAiModel] : []),
        ...TOP_CHATGPT_MODELS,
        ...(userOpenAiModel && !useUserFirst ? [userOpenAiModel] : []),
        'gpt-4.1',
        'gpt-4o',
        'gpt-4o-mini'
      ].filter((v, i, a) => Boolean(v) && a.indexOf(v) === i);

      const openAiDisplayNames = {
        'gpt-6.2-sol': 'ChatGPT (gpt-6.2-sol)',
        'gpt-6.2-astra': 'ChatGPT (gpt-6.2-astra)',
        'gpt-6.1-sol': 'ChatGPT (gpt-6.1-sol)',
        'gpt-5.6-sol': 'ChatGPT (gpt-5.6-sol)',
        'gpt-5.5': 'ChatGPT (gpt-5.5)',
        'gpt-5.4': 'ChatGPT (gpt-5.4)',
        'gpt-4.1': 'ChatGPT (gpt-4.1)',
        'gpt-4o': 'ChatGPT (gpt-4o)',
        'gpt-4o-mini': 'ChatGPT (gpt-4o-mini)'
      };

      const nowMs = Date.now();
      const activeOpenAi = openAiCandidates.filter(id => (openaiModelCooldowns.get(id) || 0) <= nowMs);
      const orderedOpenAi = activeOpenAi.length > 0 ? activeOpenAi : openAiCandidates;

      for (const oModel of orderedOpenAi) {
        try {
          const res = await runOpenAICompatibleLoop({
            apiUrl: chatUrl,
            apiKey: openaiKey,
            modelId: oModel,
            messages: openAiVisionMessages,
            tools: activeTools,
            onToolCall: context.onToolCall,
            temperature: effectiveTemperature,
            maxTokens: effectiveMaxTokens,
            timeoutMs: (hasPdfAttachments || isMedicalMode || Boolean(activeTools?.length)) ? 16000 : (isFastCasualTurn ? 7000 : 11000)
          });
          if (res.ok && (res.text || res.alreadyReplied)) {
            openaiModelCooldowns.delete(oModel);
            openaiAccountBlocks.delete(accountKey);
            lastOpenAiAccountError = '';
            const cleanedText = res.alreadyReplied && !res.text ? 'Done.' : formatOutput(res.text);
            if (cleanedText || res.alreadyReplied) {
              const displayModel = openAiDisplayNames[oModel] || `ChatGPT (${oModel})`;
              if (!bypassCache && (!res.executedActions || res.executedActions.length === 0)) {
                responseCache.set(cacheKey, { text: cleanedText, model: displayModel, timestamp: Date.now() });
              }
              return {
                success: true,
                text: cleanedText || 'Done.',
                model: displayModel,
                medicalMode: isMedicalMode,
                medicalCategory: medicalAssessment.category,
                imageUrl: liveImageUrl,
                executedActions: res.executedActions || [],
                alreadyReplied: Boolean(res.alreadyReplied),
                latencyMs: Date.now() - startTime
              };
            }
          } else {
            const errBlob = `${res.errorCode || ''} ${res.errorMessage || ''}`;
            const isAccountWideQuotaOrAuth =
              res.status === 401 ||
              (res.status === 429 && /insufficient_quota|no credits|billing/i.test(errBlob));
            if (isAccountWideQuotaOrAuth) {
              lastOpenAiAccountError = res.errorMessage || res.errorCode || `HTTP ${res.status}`;
              openaiAccountBlocks.set(accountKey, Date.now() + 5 * 60 * 1000);
              console.warn(`[Athena AI] OpenAI Tier-1 paused 5m (${res.status}: ${lastOpenAiAccountError}) — using instant fallback.`);
              break;
            }
            if (res.status === 404) {
              openaiModelCooldowns.set(oModel, Date.now() + 6 * 60 * 60 * 1000);
            } else if (res.status === 429 || res.status >= 500) {
              openaiModelCooldowns.set(oModel, Date.now() + 90 * 1000);
            }
          }
        } catch {
          openaiModelCooldowns.set(oModel, Date.now() + 30 * 1000);
        }
      }
    }
  }

  // Tier 1.5: OpenRouter ChatGPT Engine (if OPENROUTER_API_KEY configured)
  const openRouterKey = process.env.OPENROUTER_API_KEY?.trim();
  if (openRouterKey && !hasPdfAttachments && runtimeAiProviderOverride !== 'gemini') {
    try {
      const orModel = process.env.OPENROUTER_MODEL?.trim() || 'openai/gpt-4o-mini';
      const res = await runOpenAICompatibleLoop({
        apiUrl: 'https://openrouter.ai/api/v1/chat/completions',
        apiKey: openRouterKey,
        modelId: orModel,
        messages: openAiVisionMessages,
        tools: activeTools,
        onToolCall: context.onToolCall,
        temperature: effectiveTemperature,
        maxTokens: effectiveMaxTokens,
        timeoutMs: 18000
      });
      if (res.ok && res.text) {
        const cleanedText = formatOutput(res.text);
        if (cleanedText) {
          const displayModel = `ChatGPT OpenRouter (${orModel})`;
          if (!bypassCache && (!res.executedActions || res.executedActions.length === 0)) {
            responseCache.set(cacheKey, { text: cleanedText, model: displayModel, timestamp: Date.now() });
          }
          return {
            success: true,
            text: cleanedText,
            model: displayModel,
            medicalMode: isMedicalMode,
            medicalCategory: medicalAssessment.category,
            imageUrl: liveImageUrl,
            executedActions: res.executedActions || [],
            alreadyReplied: Boolean(res.alreadyReplied),
            latencyMs: Date.now() - startTime
          };
        }
      }
    } catch { /* cascade */ }
  }

  // Tier 2: Google Gemini Fallback (only when OPENAI_API_KEY is unset or unavailable)
  const geminiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || process.env.GEMINI_KEY;
  if (!openaiKey && !openRouterKey && !warnedMissingOpenAi) {
    warnedMissingOpenAi = true;
    console.warn('[AI Engine] OPENAI_API_KEY is not set in environment — using Gemini fallback until OPENAI_API_KEY is configured for ChatGPT.');
  }
  if (geminiKey) {
    const userModel = process.env.GEMINI_MODEL?.trim();
    const candidateModels = [
      ...(userModel ? [userModel] : []),
      'gemini-3.6-flash',
      'gemini-3.5-flash',
      'gemini-flash-lite-latest',
      'gemini-3.5-flash-lite',
      'gemini-flash-latest'
    ].filter((v, i, a) => Boolean(v) && a.indexOf(v) === i);

    const modelDisplayNames = {
      'gemini-3.6-flash': 'Gemini 3.6 Flash',
      'gemini-3.5-flash': 'Gemini 3.5 Flash',
      'gemini-3.8-flash': 'Gemini 3.8 Flash',
      'gemini-3.5-flash-lite': 'Gemini 3.5 Flash Lite',
      'gemini-flash-lite-latest': 'Gemini Flash Lite',
      'gemini-flash-latest': 'Gemini Flash'
    };

    const nowMs = Date.now();
    const activeCandidates = candidateModels.filter(id => (geminiModelCooldowns.get(id) || 0) <= nowMs);
    const orderedModels = activeCandidates.length > 0 ? activeCandidates : candidateModels;

    for (let mIdx = 0; mIdx < orderedModels.length; mIdx++) {
      const modelId = orderedModels[mIdx];
      try {
        const geminiUrl = `https://generativelanguage.googleapis.com/v1beta/models/${modelId}:generateContent?key=${geminiKey}`;
        const supportsThinkingBudget = !modelId.includes('lite') && (modelId.includes('gemini-3') || modelId.includes('2.5'));
        const hasTools = Boolean(activeTools?.length && typeof context.onToolCall === 'function');
        const turnContents = geminiContents.map(c => ({ role: c.role, parts: c.parts.map(p => ({ ...p })) }));
        const executedActions = [];
        let alreadyReplied = false;
        let finalText = '';
        let abortedByError = false;

        let enforcedGeminiRetry = false;
        for (let toolRound = 0; toolRound < (hasTools ? 4 : 1); toolRound++) {
          const forceRequiredTool = Boolean(hasTools && enforcedGeminiRetry && executedActions.length === 0);
          const payload = {
            system_instruction: {
              parts: [{ text: systemInstructions }]
            },
            contents: turnContents,
            ...(hasTools ? { tools: [{ functionDeclarations: activeTools }] } : {}),
            ...(forceRequiredTool ? { toolConfig: { functionCallingConfig: { mode: 'ANY' } } } : {}),
            generationConfig: {
              temperature: isMedicalMode ? 0.3 : (isConversational ? 0.38 : 0.65),
              topP: 0.9,
              maxOutputTokens: isMedicalMode ? (isConversational ? 1800 : 3072) : (isFastCasualTurn ? 650 : (isConversational ? 900 : 3072)),
              ...(supportsThinkingBudget ? { thinkingConfig: { thinkingBudget: isMedicalMode ? 256 : ((isFastCasualTurn || (isConversational && !isComplexReasoning && !hasPdfAttachments)) ? 0 : (isConversational ? 128 : 512)) } } : {})
            },
            safetySettings: [
              { category: 'HARM_CATEGORY_HARASSMENT', threshold: 'BLOCK_NONE' },
              { category: 'HARM_CATEGORY_HATE_SPEECH', threshold: 'BLOCK_NONE' },
              { category: 'HARM_CATEGORY_SEXUALLY_EXPLICIT', threshold: 'BLOCK_NONE' },
              { category: 'HARM_CATEGORY_DANGEROUS_CONTENT', threshold: 'BLOCK_NONE' }
            ]
          };

          const controller = new AbortController();
          const reqTimeout = mIdx === 0
            ? ((hasPdfAttachments || isMedicalMode || hasTools) ? 14000 : (isFastCasualTurn ? 5500 : 8000))
            : (isFastCasualTurn ? 4500 : 6500);
          const timeoutId = setTimeout(() => controller.abort(), reqTimeout);

          let res;
          try {
            res = await fetch(geminiUrl, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(payload),
              signal: controller.signal
            });
          } finally {
            clearTimeout(timeoutId);
          }

          if (res.status === 400 && payload.generationConfig.thinkingConfig) {
            delete payload.generationConfig.thinkingConfig;
            const retryController = new AbortController();
            const retryTimeoutId = setTimeout(() => retryController.abort(), reqTimeout);
            try {
              res = await fetch(geminiUrl, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload),
                signal: retryController.signal
              });
            } finally {
              clearTimeout(retryTimeoutId);
            }
          }

          if (!res.ok) {
            if (res.status === 404) {
              geminiModelCooldowns.set(modelId, Date.now() + 6 * 60 * 60 * 1000);
            } else if (res.status === 429) {
              const errJson = await res.json().catch(() => null);
              const errMsg = String(errJson?.error?.message || '');
              const isZeroQuota = /limit:\s*0|quota_limit_value[^0-9]*0\b/i.test(errMsg);
              geminiModelCooldowns.set(modelId, Date.now() + (isZeroQuota ? 30 * 60 * 1000 : 15 * 1000));
            } else if (res.status >= 500) {
              geminiModelCooldowns.set(modelId, Date.now() + 90 * 1000);
            }
            abortedByError = true;
            break;
          }

          const data = await res.json();
          const candidateContent = data?.candidates?.[0]?.content;
          const parts = candidateContent?.parts || [];
          const fnCalls = parts.filter(p => p && p.functionCall && typeof p.functionCall.name === 'string');

          if (hasTools && fnCalls.length > 0 && toolRound < 3) {
            turnContents.push(candidateContent);
            const fnResponses = [];
            for (const p of fnCalls) {
              const fc = p.functionCall;
              let actionResult = { ok: false, error: 'Action handler failed.' };
              try {
                actionResult = await context.onToolCall(fc.name, fc.args || {});
              } catch (err) {
                actionResult = { ok: false, error: err?.message || 'Action execution threw an error.' };
              }
              if (actionResult?.alreadyReplied) alreadyReplied = true;
              executedActions.push({ name: fc.name, args: fc.args || {}, result: actionResult });
              if (actionResult?.alreadyReplied && fc.name === 'request_enuke') {
                finalText = actionResult.summary || 'Enuke authorization card dispatched.';
                break;
              }
              fnResponses.push({
                functionResponse: {
                  name: fc.name,
                  ...(fc.id ? { id: fc.id } : {}),
                  response: { result: actionResult }
                }
              });
            }
            if (alreadyReplied && finalText) break;
            turnContents.push({ role: 'user', parts: fnResponses });
            continue;
          }

          finalText = parts.filter(p => !p.thought && typeof p.text === 'string').map(p => p.text).join('');
          if (hasTools && !enforcedGeminiRetry && executedActions.length === 0 && isUnbackedActionClaim(finalText) && toolRound < 2) {
            enforcedGeminiRetry = true;
            turnContents.push({ role: 'model', parts: [{ text: finalText }] });
            turnContents.push({
              role: 'user',
              parts: [{ text: `[SYSTEM ENFORCEMENT]: You claimed or promised an action ("${finalText.slice(0, 140)}") WITHOUT calling any tool! Nothing changed or sent in Discord/DB. Call the appropriate function tool RIGHT NOW (welcome_leave_manage, announcement_manage, server_automation_manage, server_config_action, voice_control, run_athena_command, etc.) to execute it first, or explain honestly if denied/failed.` }]
            });
            continue;
          }
          break;
        }

        if (!abortedByError && ((finalText && finalText.trim()) || alreadyReplied)) {
          geminiModelCooldowns.delete(modelId);
          const latencyMs = Date.now() - startTime;
          const cleanedText = alreadyReplied && !finalText?.trim() ? 'Done.' : formatOutput(finalText.trim());
          if (cleanedText || alreadyReplied) {
            const displayModel = modelDisplayNames[modelId] || modelId;
            if (!bypassCache && executedActions.length === 0) {
              responseCache.set(cacheKey, { text: cleanedText, model: displayModel, timestamp: Date.now() });
            }
            return {
              success: true,
              text: cleanedText || 'Done.',
              model: displayModel,
              medicalMode: isMedicalMode,
              medicalCategory: medicalAssessment.category,
              imageUrl: liveImageUrl,
              executedActions,
              alreadyReplied,
              latencyMs
            };
          }
        }
      } catch {
        geminiModelCooldowns.set(modelId, Date.now() + 30 * 1000);
      }
    }
  }

  // Tier 3: Groq API (if GROQ_API_KEY configured — great multilingual/Llama-3.3 speed)
  const groqKey = process.env.GROQ_API_KEY?.trim();
  if (groqKey && !hasPdfAttachments) {
    try {
      const res = await runOpenAICompatibleLoop({
        apiUrl: 'https://api.groq.com/openai/v1/chat/completions',
        apiKey: groqKey,
        modelId: process.env.GROQ_MODEL?.trim() || 'llama-3.3-70b-versatile',
        messages: openAiMessages,
        tools: activeTools,
        onToolCall: context.onToolCall,
        temperature: effectiveTemperature,
        maxTokens: effectiveMaxTokens,
        timeoutMs: 18000
      });
      if (res.ok && res.text) {
        const cleanedText = formatOutput(res.text);
        if (cleanedText) {
          if (!bypassCache && (!res.executedActions || res.executedActions.length === 0)) {
            responseCache.set(cacheKey, { text: cleanedText, model: 'Groq Llama 3.3', timestamp: Date.now() });
          }
          return {
            success: true,
            text: cleanedText,
            model: 'Groq Llama 3.3',
            medicalMode: isMedicalMode,
            medicalCategory: medicalAssessment.category,
            imageUrl: liveImageUrl,
            executedActions: res.executedActions || [],
            alreadyReplied: Boolean(res.alreadyReplied),
            latencyMs: Date.now() - startTime
          };
        }
      }
    } catch { /* cascade */ }
  }

  const edgeMessages = activeTools?.length
    ? [
        ...openAiMessages,
        {
          role: 'system',
          content: 'IMPORTANT: Live action/command tools are unavailable on this text fallback. NEVER claim you moved, set, updated, or executed anything right now — tell the user briefly to try again in a few seconds.'
        }
      ]
    : openAiMessages;

  // Tier 4: Resilient Neural Edge Provider (Pollinations.ai via multi-turn POST JSON — fast timeout)
  const models = ['openai-fast'];
  for (const model of models) {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 5000);

      const res = await fetch('https://text.pollinations.ai/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messages: edgeMessages,
          model,
          seed: Math.floor(Math.random() * 10000)
        }),
        signal: controller.signal
      });

      clearTimeout(timeoutId);

      if (res.ok) {
        const text = await res.text();
        if (text && text.trim() && !text.includes('Free limit reached') && !text.includes('pollen key')) {
          const latencyMs = Date.now() - startTime;
          const cleanedText = formatOutput(text.trim());
          if (!bypassCache) {
            responseCache.set(cacheKey, { text: cleanedText, model: `Athena Neural (${model})`, timestamp: Date.now() });
          }
          return {
            success: true,
            text: cleanedText,
            model: `Athena Neural (${model})`,
            medicalMode: isMedicalMode,
            medicalCategory: medicalAssessment.category,
            imageUrl: liveImageUrl,
            executedActions: [],
            latencyMs
          };
        }
      }
    } catch {
      // Continue to next model
    }
  }

  // Tier 5: Cloudflare Workers AI Edge Provider (fast timeout)
  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 5000);
    const transcript = historyList.map(h => `${h.role === 'assistant' ? 'Athena' : (h.authorName || 'User')}: ${h.content}`).join('\n');

    const workerRes = await fetch('https://devtoolbox-api.devtoolbox-api.workers.dev/ai/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        prompt: `${systemInstructions}\n\n${transcript ? `Recent Chat:\n${transcript}\n` : ''}${currentUserTurnText}\nAthena:`,
        max_tokens: 1800
      }),
      signal: controller.signal
    });

    clearTimeout(timeoutId);

    if (workerRes.ok) {
      const data = await workerRes.json();
      const responseText = data?.response || data?.text;
      if (responseText && responseText.trim()) {
        const latencyMs = Date.now() - startTime;
        const cleanedText = formatOutput(responseText.trim());
        if (!bypassCache) {
          responseCache.set(cacheKey, { text: cleanedText, model: 'Athena Neural Edge', timestamp: Date.now() });
        }
        return {
          success: true,
          text: cleanedText,
          model: 'Athena Neural Edge',
          medicalMode: isMedicalMode,
          medicalCategory: medicalAssessment.category,
          imageUrl: liveImageUrl,
          executedActions: [],
          latencyMs
        };
      }
    }
  } catch {
    // Edge failed
  }

  return {
    success: false,
    error: 'Neural engine edge providers currently unreachable.'
  };
}

export function getAiRuntimeStatus() {
  const now = Date.now();
  const formatCooldowns = (map) => Array.from(map.entries())
    .filter(([, exp]) => exp > now)
    .map(([id, exp]) => ({ id, remainingSec: Math.ceil((exp - now) / 1000) }));

  const envOpenAi = process.env.OPENAI_MODEL?.trim();
  const effectiveOpenAi = envOpenAi && (runtimeOpenAiModelExplicit || !LEGACY_OPENAI_MODELS.has(envOpenAi.toLowerCase()))
    ? envOpenAi
    : 'auto (gpt-6.2-sol -> gpt-6.2-astra -> gpt-5.6-sol)';
  const blockedCount = Array.from(openaiAccountBlocks.values()).filter((exp) => exp > now).length;

  return {
    providerOverride: runtimeAiProviderOverride || 'auto',
    openaiConfigured: Boolean(process.env.OPENAI_API_KEY?.trim()),
    openaiModel: effectiveOpenAi,
    openaiBillingBlocked: blockedCount > 0,
    lastOpenAiAccountError: blockedCount > 0 ? lastOpenAiAccountError : '',
    openRouterConfigured: Boolean(process.env.OPENROUTER_API_KEY?.trim()),
    openRouterModel: process.env.OPENROUTER_MODEL?.trim() || 'openai/gpt-4o-mini',
    geminiConfigured: Boolean(process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || process.env.GEMINI_KEY),
    geminiModel: process.env.GEMINI_MODEL?.trim() || 'auto (gemini-3.6-flash cascade)',
    openaiCooldowns: formatCooldowns(openaiModelCooldowns),
    geminiCooldowns: formatCooldowns(geminiModelCooldowns),
    accountBlocks: blockedCount,
    responseCacheSize: responseCache.size,
    channelMemoryCount: aiChannelMemory.size
  };
}

export function setAiRuntimeOverride({ provider, openaiModel, geminiModel } = {}) {
  if (provider !== undefined) {
    const clean = String(provider || '').toLowerCase().trim();
    if (!clean || clean === 'auto' || clean === 'default' || clean === 'reset') {
      runtimeAiProviderOverride = null;
    } else if (['openai', 'gemini', 'openrouter'].includes(clean)) {
      runtimeAiProviderOverride = clean;
    }
  }
  if (openaiModel !== undefined) {
    const clean = String(openaiModel || '').trim();
    if (!clean || clean === 'auto' || clean === 'reset') {
      delete process.env.OPENAI_MODEL;
      runtimeOpenAiModelExplicit = false;
    } else {
      process.env.OPENAI_MODEL = clean;
      runtimeOpenAiModelExplicit = true;
    }
  }
  if (geminiModel !== undefined) {
    const clean = String(geminiModel || '').trim();
    if (!clean || clean === 'auto' || clean === 'reset') delete process.env.GEMINI_MODEL;
    else process.env.GEMINI_MODEL = clean;
  }
  return getAiRuntimeStatus();
}

export function clearAiBackoffs() {
  const cleared = geminiModelCooldowns.size + openaiModelCooldowns.size + openaiAccountBlocks.size + responseCache.size;
  geminiModelCooldowns.clear();
  openaiModelCooldowns.clear();
  openaiAccountBlocks.clear();
  responseCache.clear();
  return cleared;
}

export function clearAllAiChannelMemory() {
  const count = aiChannelMemory.size;
  aiChannelMemory.clear();
  return count;
}

const TOX_ZERO_WIDTH_RE = /[\u200B-\u200D\uFEFF\u2060]/g;
const TOX_IPV4_RE = /\b(?:(?:25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)\.){3}(?:25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)\b/;
const TOX_DOX_KEYWORDS_RE = /\b(dox|doxx|doxxed|doxxing|swat|swatted|swatting|leak|leaked|leaking|ip address|grabify|iplogger|lives at|house address|home address|their address|his address|her address|phone number)\b/i;
const TOX_IP_ASSIGN_RE = /ip\s*[:=]/i;
const TOX_SSN_RE = /\b\d{3}-\d{2}-\d{4}\b/;
const TOX_PHONE_RE = /\b(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}\b/;
const TOX_PHYS_ADDR_RE = /(lives at|resides at|address is|house is)\s+([0-9]+\s+[a-z0-9\s,]+)/i;
const TOX_DEATH_THREATS_RE = /\b(kill your\s*self|kys|hang your\s*self|slit your\s*(throat|wrist)|hope you die|go die|murder you|die in a fire|drink bleach)\b/i;
const TOX_SEVERE_SLURS_RE = /\b(nigger|nigga|faggot|retard|retarded)\b/i;

/**
 * Scans a message for severe toxicity, aggressive arguments/harassment,
 * and malicious doxxing attempts (IP addresses, physical addresses, SSNs, phone numbers).
 */
export function scanToxicityAndSentiment(text) {
  if (!text || typeof text !== 'string') {
    return { isThreat: false };
  }

  const normalized = text.replace(TOX_ZERO_WIDTH_RE, '');
  const clean = normalized.toLowerCase().trim();
  if (!clean) return { isThreat: false };

  // 1. Doxxing Detection Patterns (module-scoped pre-compiled regexes)
  if (TOX_SSN_RE.test(normalized)) {
    return {
      isThreat: true,
      category: 'Doxxing Attempt (Social Security Number)',
      reason: 'Sharing personal identifiable Social Security numbers is strictly prohibited under zero-tolerance safety policies.',
      severity: 'CRITICAL',
      detectedPattern: 'SSN Pattern Match'
    };
  }

  const hasDoxKeywords = TOX_DOX_KEYWORDS_RE.test(clean);
  const ipMatch = TOX_IPV4_RE.exec(normalized);
  if (ipMatch && (hasDoxKeywords || TOX_IP_ASSIGN_RE.test(clean))) {
    return {
      isThreat: true,
      category: 'Doxxing Attempt (IP Address Broadcast)',
      reason: `Malicious exposure or targeted leaking of IP address (${ipMatch[0]}).`,
      severity: 'HIGH',
      detectedPattern: ipMatch[0]
    };
  }

  if (hasDoxKeywords && TOX_PHONE_RE.test(normalized)) {
    return {
      isThreat: true,
      category: 'Doxxing Attempt (Phone Number Exposure)',
      reason: 'Malicious publishing or leaking of private phone numbers.',
      severity: 'HIGH',
      detectedPattern: 'Phone Number in Dox Context'
    };
  }

  if (hasDoxKeywords && TOX_PHYS_ADDR_RE.test(clean)) {
    return {
      isThreat: true,
      category: 'Doxxing Attempt (Physical Address Exposure)',
      reason: 'Publishing physical residential addresses or targeted doxxing.',
      severity: 'CRITICAL',
      detectedPattern: 'Physical Address Dox Pattern'
    };
  }

  // 2. Severe Toxicity & Extreme Harassment
  if (TOX_DEATH_THREATS_RE.test(clean)) {
    return {
      isThreat: true,
      category: 'Severe Toxicity & Violent Threats',
      reason: 'Direct death threats, self-harm encouragement, or violent harassment detected.',
      severity: 'CRITICAL',
      detectedPattern: 'Severe Toxicity / Threat Trigger'
    };
  }

  // Targeted malicious hate slurs / severe harassment
  if (TOX_SEVERE_SLURS_RE.test(clean)) {
    return {
      isThreat: true,
      category: 'Severe Toxicity & Harassment',
      reason: 'Use of prohibited hate slurs or extreme toxic behavior.',
      severity: 'HIGH',
      detectedPattern: 'Hate Speech / Slur Trigger'
    };
  }

  return { isThreat: false };
}

/**
 * Analyzes ticket inquiry details, classifies the ticket into a category,
 * determines urgency/priority, creates an executive summary, and suggests staff actions.
 */
export async function generateTicketTriage({ title, inquiry, docs, details, user }) {
  const combinedText = `${title || ''} ${inquiry || ''} ${docs || ''} ${details || ''}`.trim();
  const lower = combinedText.toLowerCase();

  let category = 'General Support & Inquiry';
  let priority = 'Normal';
  let recommendedAction = 'Review member details and respond promptly.';
  let summary = 'User opened a general support ticket seeking server or bot assistance.';

  if (/\b(ban|unban|banned|appeal|unpunish|false ban|punishment|quarantine|unquarantine|appeal ban)\b/i.test(lower)) {
    category = 'Ban Appeal & Punishment Dispute';
    priority = 'Urgent';
    recommendedAction = 'Cross-examine server moderation audit logs and punishment history before ruling on appeal.';
    summary = `Member ${user ? `<@${user.id}>` : 'User'} is submitting an appeal regarding an active server ban or moderation penalty.`;
  } else if (/\b(buy|bought|purchase|payment|pay|coin|coins|shop|balance|money|refund|transaction|store|perk|fulfill)\b/i.test(lower)) {
    category = 'Billing & Store Fulfillment';
    priority = 'High';
    recommendedAction = 'Verify coin ledger or payment confirmation and ensure role rewards were properly granted.';
    summary = 'Inquiry concerning server store purchases, coin balances, or role reward fulfillment.';
  } else if (/\b(bug|exploit|glitch|error|crash|broken|failed|exception|not working|defect)\b/i.test(lower)) {
    category = 'Bug & Exploit Report';
    priority = 'High';
    recommendedAction = 'Verify reproduction steps in test channel and alert developer if reproducible.';
    summary = 'Report detailing unexpected software behavior, bot error, or exploit potential.';
  } else if (/\b(raid|scam|scammer|dox|doxx|harass|harassment|bully|threat|toxic|rule break|rulebreaker|nsfw)\b/i.test(lower)) {
    category = 'Member Harassment & Safety Report';
    priority = 'Urgent';
    recommendedAction = 'Review chat evidence / screenshots and isolate offending parties if rules were breached.';
    summary = 'Safety report regarding server member misconduct, harassment, or security breach.';
  } else if (/\b(partner|partnership|affiliate|collab|collaboration)\b/i.test(lower)) {
    category = 'Partnership & Collaboration';
    priority = 'Normal';
    recommendedAction = 'Check partnership requirements against member server metrics.';
    summary = 'Member inquiry concerning server partnership or collaborative events.';
  }

  // Refine summary if inquiry text is provided
  if (details && details.trim().length > 10) {
    const cleanDetails = details.trim().replace(/\n+/g, ' ');
    const snippet = cleanDetails.length > 140 ? cleanDetails.substring(0, 137) + '...' : cleanDetails;
    summary = `"${snippet}"`;
  } else if (inquiry && inquiry.trim().length > 5) {
    const cleanInquiry = inquiry.trim().replace(/\n+/g, ' ');
    summary = `"${cleanInquiry}"`;
  }

  return {
    category,
    priority,
    summary,
    recommendedAction
  };
}

/**
 * Builds an interactive Components V2 / CV2 container card for staff triage
 */
export function buildTicketTriageContainer({ category, priority, summary, recommendedAction, user }) {
  const priorityEmoji = priority === 'Urgent' ? WRONG_EMOJI : (priority === 'High' ? WARN_EMOJI : UPTIME_EMOJI);

  return {
    type: 17,
    components: [
      {
        type: 10,
        content: `# ${getRandomHeadingGlyph()} Smart Ticket Triage | ${TICK_EMOJI}`
      },
      { type: 14, divider: true },
      {
        type: 10,
        content:
          `-# **Classification Category:** \`[${category}]\`\n` +
          `-# **Triage Priority:** ${priorityEmoji} \`[${priority}]\`\n` +
          `-# **Member:** ${user ? `<@${user.id}>` : 'User'}\n\n` +
          `**AI Executive Summary:**\n` +
          `-# ${summary}\n\n` +
          `**Recommended Staff Action:**\n` +
          `-# ${BULLET_EMOJI} ${recommendedAction}`
      },
      { type: 14, divider: true },
      {
        type: 10,
        content: `-# **Athena Prime Neural Triage Assistant \u2022 V1.0**`
      }
    ]
  };
}

export default generateAIResponse;
