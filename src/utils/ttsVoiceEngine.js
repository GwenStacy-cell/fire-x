import fetch from 'node-fetch';
import ffmpegPath from 'ffmpeg-static';
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';
import { Client, handle_file } from '@gradio/client';
import { BULLET_EMOJI } from './emojis.js';

export const DEFAULT_ELEVENLABS_KEY = 'sk_845276d5fc9bc469f741269cf184beb48a9d44e03c104e04';

export const CELEBRITY_VOICES = {
  // --- WORLD LEADERS ---
  trump: {
    id: 'trump',
    aliases: ['donaldtrump', 'donald', 'potus45'],
    name: 'Donald Trump',
    category: 'World Leaders',
    elevenLabsVoiceId: 'pNInz6obpgDQGcFmaJgB', // Adam - Deep American Orator
    neuralVoice: 'en-US-RogerNeural',
    pitch: '-4Hz',
    rate: '-5%',
    baseLang: 'en-US',
    description: '45th U.S. President confident, low-mid resonant speech delivery',
    filter: 'equalizer=f=180:t=q:w=1.2:g=7,equalizer=f=1100:t=q:w=1.4:g=6,equalizer=f=2300:t=q:w=1.5:g=3.5,acompressor=threshold=-11dB:ratio=4.5:attack=12:release=75,atempo=0.96'
  },
  modi: {
    id: 'modi',
    aliases: ['narendramodi', 'pmmodi', 'namo'],
    name: 'Narendra Modi',
    category: 'World Leaders',
    elevenLabsVoiceId: 'VR6AewLTigWG4xSOukaG', // Arnold - Authoritative Orator
    neuralVoice: 'en-IN-PrabhatNeural',
    pitch: '-2Hz',
    rate: '-8%',
    baseLang: 'en-IN',
    description: 'Prime Minister authoritative orator voice with deep resonant cadence',
    filter: 'equalizer=f=145:t=q:w=1.8:g=8,equalizer=f=1900:t=q:w=1.2:g=4,acompressor=threshold=-13dB:ratio=3.8:attack=20:release=100,atempo=0.91'
  },
  obama: {
    id: 'obama',
    aliases: ['barackobama', 'barack', 'potus44'],
    name: 'Barack Obama',
    category: 'World Leaders',
    elevenLabsVoiceId: 'onwK4e9ZLuTAKqWW03F9', // Daniel - Deep Broadcaster
    neuralVoice: 'en-US-ChristopherNeural',
    pitch: '-6Hz',
    rate: '-10%',
    baseLang: 'en-US',
    description: '44th U.S. President measured, resonant speech cadence',
    filter: 'equalizer=f=195:t=q:w=1.5:g=6,equalizer=f=3100:t=q:w=1.2:g=3.5,acompressor=threshold=-12dB:ratio=3.2:attack=18:release=90,atempo=0.92'
  },

  // --- POP ICONS & SINGERS ---
  mj: {
    id: 'mj',
    aliases: ['michaeljackson', 'jackson', 'kingofpop'],
    name: 'Michael Jackson',
    category: 'Pop Icons',
    elevenLabsVoiceId: 'TX3LPaxmHKxFdv7VOQHJ', // Liam - Agile Pop Tenor
    neuralVoice: 'en-US-SteffanNeural',
    pitch: '+12Hz',
    rate: '+4%',
    baseLang: 'en-US',
    description: 'King of Pop energetic tenor voice with signature vocal vibrato',
    filter: 'asetrate=24000*1.12,atempo=0.89,highpass=f=220,equalizer=f=3800:t=q:w=1:g=8.5,equalizer=f=7500:t=q:w=1.2:g=5,vibrato=f=6.2:d=0.35'
  },
  taylor: {
    id: 'taylor',
    aliases: ['taylorswift', 'swift'],
    name: 'Taylor Swift',
    category: 'Pop Icons',
    elevenLabsVoiceId: 'XrExE9yKIg1WjnnlVkGX', // Matilda - Warm Melodic Pop Female
    neuralVoice: 'en-US-EmmaNeural',
    pitch: '+4Hz',
    rate: '-2%',
    baseLang: 'en-US',
    description: 'Pop superstar warm acoustic vocal with airy melodic brightness',
    filter: 'equalizer=f=4500:t=q:w=1.2:g=6,equalizer=f=9000:t=q:w=1.5:g=4,acompressor=threshold=-14dB:ratio=2.8:attack=15:release=100,aecho=0.8:0.85:20:0.15'
  },
  ariana: {
    id: 'ariana',
    aliases: ['arianagrande', 'grande'],
    name: 'Ariana Grande',
    category: 'Pop Icons',
    elevenLabsVoiceId: 'XrExE9yKIg1WjnnlVkGX', // Matilda - Soprano
    neuralVoice: 'en-US-AnaNeural',
    pitch: '+14Hz',
    rate: '0%',
    baseLang: 'en-US',
    description: 'Whistle-register pop soprano voice with airy treble shimmer',
    filter: 'equalizer=f=8000:t=q:w=1.5:g=5,aecho=0.8:0.9:30:0.22'
  },
  sabrina: {
    id: 'sabrina',
    aliases: ['sabrinacarpenter', 'carpenter'],
    name: 'Sabrina Carpenter',
    category: 'Pop Icons',
    elevenLabsVoiceId: 'EXAVITQu4vr4xnSDxMaL', // Sarah - Intimate Pop Female
    neuralVoice: 'en-US-JennyNeural',
    pitch: '+6Hz',
    rate: '+2%',
    baseLang: 'en-US',
    description: 'Modern smooth acoustic pop vocal with crisp intimate tone',
    filter: 'equalizer=f=3800:t=q:w=1:g=4.5,acompressor=threshold=-14dB:ratio=2.5'
  },
  bieber: {
    id: 'bieber',
    aliases: ['justinbieber', 'justin'],
    name: 'Justin Bieber',
    category: 'Pop Icons',
    elevenLabsVoiceId: 'TX3LPaxmHKxFdv7VOQHJ', // Liam - Pop Tenor
    neuralVoice: 'en-CA-LiamNeural',
    pitch: '+6Hz',
    rate: '+3%',
    baseLang: 'en-CA',
    description: 'Chart-topping pop tenor voice with smooth vocal compression',
    filter: 'equalizer=f=3000:t=q:w=1.2:g=4,acompressor=threshold=-15dB:ratio=3'
  },
  eminem: {
    id: 'eminem',
    aliases: ['slimshady', 'shady', 'marshall'],
    name: 'Eminem',
    category: 'Pop Icons',
    elevenLabsVoiceId: 'ErXwobaYiN019PkySvjV', // Antoni - Articulate Rapid Male
    neuralVoice: 'en-US-BrianNeural',
    pitch: '+4Hz',
    rate: '+18%',
    baseLang: 'en-US',
    description: 'Rapid, punchy rhythmic rap delivery with crisp articulation',
    filter: 'equalizer=f=2200:t=q:w=1:g=5,acompressor=threshold=-12dB:ratio=4:attack=10:release=80'
  },
  drake: {
    id: 'drake',
    aliases: ['champagnepapi', 'drizzy'],
    name: 'Drake',
    category: 'Pop Icons',
    elevenLabsVoiceId: 'IKne3meq5aSn9XLyUdCD', // Charlie - Relaxed Cadence
    neuralVoice: 'en-US-AndrewNeural',
    pitch: '-4Hz',
    rate: '-5%',
    baseLang: 'en-US',
    description: 'Smooth, relaxed Canadian/US hip-hop flow with warm vocal tone',
    filter: 'equalizer=f=180:t=q:w=1.5:g=4,equalizer=f=2400:t=q:w=1:g=3'
  },
  snoop: {
    id: 'snoop',
    aliases: ['snoopdogg', 'snoopdog', 'dogg'],
    name: 'Snoop Dogg',
    category: 'Pop Icons',
    elevenLabsVoiceId: 'JBFqnCBsd6RMkjVDRZzb', // George - Laid-Back Drawl
    neuralVoice: 'en-US-GuyNeural',
    pitch: '-6Hz',
    rate: '-14%',
    baseLang: 'en-US',
    description: 'Relaxed West Coast drawl with smooth laid-back cadence',
    filter: 'equalizer=f=150:t=q:w=2:g=4,lowpass=f=7500'
  },
  billie: {
    id: 'billie',
    aliases: ['billieeilish', 'eilish'],
    name: 'Billie Eilish',
    category: 'Pop Icons',
    elevenLabsVoiceId: 'EXAVITQu4vr4xnSDxMaL', // Sarah - Intimate Breathy Female
    neuralVoice: 'en-US-AriaNeural',
    pitch: '-2Hz',
    rate: '-8%',
    baseLang: 'en-US',
    description: 'Intimate breathy vocal with soft acoustic closeness',
    filter: 'equalizer=f=5000:t=q:w=1.5:g=4,acompressor=threshold=-20dB:ratio=4'
  },

  // --- VISIONARIES & LEGENDS ---
  freeman: {
    id: 'freeman',
    aliases: ['morganfreeman', 'morgan'],
    name: 'Morgan Freeman',
    category: 'Visionaries',
    elevenLabsVoiceId: 'onwK4e9ZLuTAKqWW03F9', // Daniel - Legendary Baritone
    neuralVoice: 'en-US-GuyNeural',
    pitch: '-12Hz',
    rate: '-14%',
    baseLang: 'en-US',
    description: 'Cinematic deep baritone voice with rich legendary gravitas',
    filter: 'equalizer=f=100:t=q:w=1.5:g=7,equalizer=f=220:t=q:w=1.5:g=4,acompressor=threshold=-16dB:ratio=3.5'
  },
  musk: {
    id: 'musk',
    aliases: ['elonmusk', 'elon'],
    name: 'Elon Musk',
    category: 'Visionaries',
    elevenLabsVoiceId: 'ErXwobaYiN019PkySvjV', // Antoni - Analytical Delivery
    neuralVoice: 'en-US-EricNeural',
    pitch: '-2Hz',
    rate: '+6%',
    baseLang: 'en-US',
    description: 'Tech innovator rapid analytical speech delivery',
    filter: 'equalizer=f=1800:t=q:w=1:g=3'
  },

  // --- ICONIC CHARACTERS ---
  vader: {
    id: 'vader',
    aliases: ['darthvader', 'darth'],
    name: 'Darth Vader',
    category: 'Iconic Characters',
    elevenLabsVoiceId: 'N2lVS1w4EtoT3dr4eOWO', // Callum - Deep Gritty Character
    neuralVoice: 'en-US-GuyNeural',
    pitch: '-20Hz',
    rate: '-18%',
    baseLang: 'en-GB',
    description: 'Galactic Empire dark lord mechanical deep resonance',
    filter: 'equalizer=f=90:t=q:w=2:g=8,flanger=delay=5:depth=2:regen=50:width=80:speed=0.5'
  },
  demon: {
    id: 'demon',
    aliases: ['monster', 'devil'],
    name: 'Demon / Monster',
    category: 'Iconic Characters',
    elevenLabsVoiceId: 'N2lVS1w4EtoT3dr4eOWO',
    neuralVoice: 'en-US-RogerNeural',
    pitch: '-25Hz',
    rate: '-20%',
    baseLang: 'en-US',
    description: 'Deep underworld terrifying monster roar with distortion',
    filter: 'asetrate=24000*0.65,atempo=1.54,volume=1.8'
  },
  robot: {
    id: 'robot',
    aliases: ['cyber', 'cyborg', 'mech'],
    name: 'Robot / Cyber',
    category: 'Iconic Characters',
    elevenLabsVoiceId: 'IKne3meq5aSn9XLyUdCD',
    neuralVoice: 'en-US-GuyNeural',
    pitch: '0Hz',
    rate: '0%',
    baseLang: 'en-US',
    description: 'Futuristic synthetic cybernetic vocoder',
    filter: 'tremolo=f=30:d=0.85,flanger'
  },
  ghost: {
    id: 'ghost',
    aliases: ['spirit', 'spooky'],
    name: 'Ghost / Spectral',
    category: 'Iconic Characters',
    elevenLabsVoiceId: 'EXAVITQu4vr4xnSDxMaL',
    neuralVoice: 'en-US-AriaNeural',
    pitch: '+10Hz',
    rate: '-10%',
    baseLang: 'en-US',
    description: 'Eerie supernatural spectral echo and reverberation',
    filter: 'vibrato=f=4.5:d=0.6,aecho=0.8:0.9:60:0.45'
  },
  chipmunk: {
    id: 'chipmunk',
    aliases: ['alvin', 'squeaky'],
    name: 'Chipmunk',
    category: 'Iconic Characters',
    elevenLabsVoiceId: 'XrExE9yKIg1WjnnlVkGX',
    neuralVoice: 'en-US-JennyNeural',
    pitch: '+30Hz',
    rate: '+25%',
    baseLang: 'en-US',
    description: 'High-speed squeaky animated cartoon voice',
    filter: 'asetrate=24000*1.55,atempo=0.65'
  },
  tactical: {
    id: 'tactical',
    aliases: ['athena', 'command', 'military', 'warroom', 'briefing', 'cute', 'operator'],
    name: 'Athena Prime Tactical AI (Cute Operator)',
    category: 'Defense Matrix',
    elevenLabsVoiceId: 'EXAVITQu4vr4xnSDxMaL',
    neuralVoice: 'en-US-AnaNeural',
    pitch: '+10Hz',
    rate: '+5%',
    baseLang: 'en-US',
    description: 'Cute, energetic high-tech anime tactical AI operator voice with clean communication filter',
    filter: 'equalizer=f=3200:t=q:w=1.2:g=4,equalizer=f=8000:t=q:w=1.5:g=3,acompressor=threshold=-12dB:ratio=3:attack=10:release=70'
  },

  // --- CUSTOM & CREATOR VOICES ---
  narutoaseem: {
    id: 'narutoaseem',
    aliases: ['narutoaseem', 'aseem', 'naruto_aseem', 'aseemnaruto'],
    name: 'Naruto Aseem',
    category: 'Custom & Creator Voices',
    elevenLabsVoiceId: process.env.NARUTO_ASEEM_VOICE_ID || null,
    elevenLabsModel: 'eleven_multilingual_v2',
    preferNeuralVoice: !process.env.NARUTO_ASEEM_VOICE_ID,
    zeroShotRef: 'data/voice_samples/naruto_aseem_ref_clean.wav',
    zeroShotFallbackRef: 'data/voice_samples/naruto_aseem_sample.mp3',
    zeroShotRefUrlEnv: 'NARUTO_ASEEM_REF_URL',
    geminiVoice: 'Puck',
    geminiStyle:
      'Audio Profile: Young South Indian Tamil male in his early-to-mid 20s sending a relaxed, warm, conversational voice note to a friend on Discord. Natural South-Indian Tamil-English cadence, authentic casual inflections and gentle upward lifts on ending phrases, smooth mid-chest warmth, no dramatic announcer voice.',
    geminiControStyle:
      'Audio Profile: Young South Indian Tamil hip-hop rapper delivering tight, rapid-fire rhythmic bars over a fast beat. Continuous energetic rap cadence, punchy clear consonants, minimal pauses, natural swagger.',
    fallbackElevenVoiceId: 'ErXwobaYiN019PkySvjV', // Antoni on eleven_multilingual_v2 (warm human chest/fund balance)
    fallbackElevenSettings: { stability: 0.40, similarity_boost: 0.78, style: 0.15, use_speaker_boost: true },
    neuralVoice: 'en-IN-PrabhatNeural',
    pitch: '+6Hz',
    rate: '+5%',
    baseLang: 'en-IN',
    description: 'Zero-shot neural voice clone of Naruto Aseem (Chatterbox/Qwen3-TTS -> Gemini Puck -> ElevenLabs Multilingual -> Edge fallback)',
    zeroShotMasterFilter: 'highpass=f=80,equalizer=f=450:t=q:w=1.2:g=-1.2,acompressor=threshold=-16dB:ratio=2:attack=25:release=110',
    zeroShotControFilter: 'atempo=1.22,highpass=f=85,equalizer=f=450:t=q:w=1.2:g=-1.0,acompressor=threshold=-15dB:ratio=2.5:attack=18:release=90,alimiter=limit=0.95',
    fallbackElevenFilter: 'highpass=f=80,equalizer=f=450:t=q:w=1.2:g=-1.5,lowpass=f=8500,acompressor=threshold=-16dB:ratio=2:attack=25:release=110',
    fallbackElevenControFilter: 'atempo=1.24,highpass=f=85,equalizer=f=450:t=q:w=1.2:g=-1.2,lowpass=f=9000,acompressor=threshold=-15dB:ratio=2.8:attack=15:release=85,alimiter=limit=0.95',
    // Non-destructive transparent mastering chain (no boxy 720Hz/1560Hz telephone boosts)
    filter: 'highpass=f=80,equalizer=f=450:t=q:w=1.2:g=-1.5,equalizer=f=8000:t=q:w=1.5:g=1.0,acompressor=threshold=-16dB:ratio=2:attack=25:release=110',
    clonedMasterFilter: 'highpass=f=80,equalizer=f=450:t=q:w=1.2:g=-1.5,acompressor=threshold=-16dB:ratio=2:attack=25:release=110'
  }
};

export const CONTRO_RAP_ELEVEN_FILTER =
  'atempo=1.38,highpass=f=95,equalizer=f=180:t=q:w=1.4:g=4.5,equalizer=f=3400:t=q:w=1.2:g=5.5,acompressor=threshold=-14dB:ratio=6:attack=3:release=35,alimiter=limit=0.95';
export const CONTRO_RAP_EDGE_FILTER =
  'atempo=1.22,highpass=f=95,equalizer=f=180:t=q:w=1.4:g=4.5,equalizer=f=3400:t=q:w=1.2:g=5.5,acompressor=threshold=-14dB:ratio=6:attack=3:release=35,alimiter=limit=0.95';
export const CONTRO_RAP_GEMINI_FILTER =
  'atempo=1.08,highpass=f=80,equalizer=f=450:t=q:w=1.2:g=-1.5,equalizer=f=3200:t=q:w=1.3:g=2.0,acompressor=threshold=-15dB:ratio=2.8:attack=15:release=85,alimiter=limit=0.95';

/**
 * Normalizes prompt punctuation so Contro Mode raps smoothly at high velocity without awkward long pauses.
 */
export function formatControRapText(text = '') {
  const cleaned = String(text || '')
    .replace(/[\r\n]+/g, ', ')
    .replace(/\.{2,}/g, ', ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';
  return cleaned;
}

/**
 * Resolves user voice input to a canonical voice object.
 */
export function resolveVoice(input) {
  if (!input || typeof input !== 'string') return null;
  const clean = input.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!clean) return null;

  for (const [key, v] of Object.entries(CELEBRITY_VOICES)) {
    if (key === clean || v.id === clean || v.aliases.includes(clean)) {
      return v;
    }
  }
  return null;
}

/**
 * Resolves either a 2-word voice name (e.g. "naruto aseem") or 1-word voice alias from prefix args.
 */
export function resolveMultiTokenVoice(args = []) {
  if (!Array.isArray(args) || args.length === 0) return { voice: null, consumed: 0 };
  if (args.length >= 2) {
    const twoWord = resolveVoice(`${args[0] || ''} ${args[1] || ''}`);
    if (twoWord) return { voice: twoWord, consumed: 2 };
  }
  const oneWord = resolveVoice(args[0]);
  if (oneWord) return { voice: oneWord, consumed: 1 };
  return { voice: null, consumed: 0 };
}

/**
 * Clones a voice sample directly into ElevenLabs Instant Voice Cloning when API key has voices_write.
 */
export async function cloneElevenLabsVoice({
  name = 'Naruto Aseem',
  filePath = null,
  audioBuffer = null,
  filename = 'voice_sample.mp3',
  description = 'Custom cloned voice for Athena Prime TTS'
} = {}) {
  const apiKey = process.env.ELEVENLABS_API_KEY || process.env.AI_VOICE_API_KEY || DEFAULT_ELEVENLABS_KEY;
  if (!apiKey) {
    return { ok: false, status: 400, error: 'Missing ElevenLabs API key.' };
  }

  let buf = audioBuffer;
  if (!buf && filePath && fs.existsSync(filePath)) {
    buf = await fs.promises.readFile(filePath);
  }
  if (!buf || !buf.length) {
    return { ok: false, status: 400, error: 'No audio sample buffer or file found to clone.' };
  }

  const lowerName = String(filename || 'sample.mp3').toLowerCase();
  const mime = lowerName.endsWith('.wav') ? 'audio/wav' : lowerName.endsWith('.ogg') ? 'audio/ogg' : 'audio/mpeg';

  const form = new FormData();
  form.append('name', String(name).slice(0, 60));
  form.append('description', String(description).slice(0, 200));
  form.append('remove_background_noise', 'true');
  form.append('files', new Blob([buf], { type: mime }), filename);

  const response = await fetch('https://api.elevenlabs.io/v1/voices/add', {
    method: 'POST',
    headers: { 'xi-api-key': apiKey },
    body: form
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    const missingPerm = /missing_permissions|voices_write/i.test(errText);
    return {
      ok: false,
      status: response.status,
      missingPermission: missingPerm,
      error: errText || `HTTP ${response.status}`
    };
  }

  const data = await response.json().catch(() => ({}));
  return {
    ok: Boolean(data?.voice_id),
    status: response.status,
    voiceId: data?.voice_id || null,
    name
  };
}

/**
 * Applies audio DSP filters to raw audio buffer using ffmpeg.
 */
async function applyAudioFilter(inputBuffer, filterString) {
  if (!filterString) return inputBuffer;
  const tmpId = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const tmpIn = path.join(os.tmpdir(), `tts_filter_in_${tmpId}.mp3`);
  const tmpOut = path.join(os.tmpdir(), `tts_filter_out_${tmpId}.mp3`);

  try {
    await fs.promises.writeFile(tmpIn, inputBuffer);
    await new Promise((resolve, reject) => {
      const proc = spawn(ffmpegPath, ['-y', '-i', tmpIn, '-af', filterString, tmpOut]);
      const timer = setTimeout(() => {
        try { proc.kill(); } catch {}
        reject(new Error('Audio filter timeout'));
      }, 6000);

      proc.on('close', code => {
        clearTimeout(timer);
        code === 0 ? resolve() : reject(new Error('Filter exited ' + code));
      });
      proc.on('error', err => {
        clearTimeout(timer);
        reject(err);
      });
    });

    if (fs.existsSync(tmpOut)) {
      return await fs.promises.readFile(tmpOut);
    }
    return inputBuffer;
  } catch (err) {
    console.error('[ttsVoiceEngine] Audio filter error:', err.message);
    return inputBuffer;
  } finally {
    try { await fs.promises.unlink(tmpIn); } catch {}
    try { await fs.promises.unlink(tmpOut); } catch {}
  }
}

/**
 * Synthesizes voice audio using ElevenLabs Flash v2.5 API.
 */
const ZERO_SHOT_PROVIDERS = [
  {
    id: 'ResembleAI/Chatterbox',
    endpoint: '/generate_tts_audio',
    timeoutMs: 18000,
    buildArgs: (text, refHandle, isContro) => ({
      text_input: text,
      audio_prompt_path_input: refHandle,
      exaggeration_input: isContro ? 0.65 : 0.55,
      temperature_input: isContro ? 0.78 : 0.72,
      seed_num_input: 0,
      cfgw_input: isContro ? 0.44 : 0.48,
      vad_trim_input: true
    })
  },
  {
    id: 'ResembleAI/chatterbox-turbo-demo',
    endpoint: '/generate',
    timeoutMs: 18000,
    buildArgs: (text, refHandle, isContro) => ({
      text,
      audio_prompt_path: refHandle,
      temperature: isContro ? 0.80 : 0.75,
      seed_num: 0,
      min_p: 0.05,
      top_p: 0.95,
      top_k: 1000,
      repetition_penalty: 1.2,
      norm_loudness: true
    })
  },
  {
    id: 'Qwen/Qwen3-TTS',
    endpoint: '/generate_voice_clone',
    timeoutMs: 20000,
    buildArgs: (text, refHandle) => ({
      ref_audio: refHandle,
      ref_text: '',
      target_text: text,
      language: 'English',
      use_xvector_only: true,
      model_size: '0.6B'
    })
  }
];

const zeroGpuClientCache = new Map();
const zeroGpuCooldowns = new Map();
let geminiTtsCooldownUntil = 0;

export function clearTtsCloneCooldowns() {
  zeroGpuCooldowns.clear();
  geminiTtsCooldownUntil = 0;
}

function withTimeout(promise, ms, label = 'operation') {
  const safePromise = Promise.resolve(promise);
  safePromise.catch(() => {});
  let timer;
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
  });
  return Promise.race([safePromise, timeoutPromise]).finally(() => clearTimeout(timer));
}

async function transcodeAudioBufferToMp3(inputBuffer, inputExt = 'wav', filterChain = null) {
  if (!ffmpegPath || !inputBuffer?.length) return inputBuffer;

  const unique = `${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
  const tmpIn = path.join(os.tmpdir(), `athena_zs_in_${unique}.${inputExt}`);
  const tmpOut = path.join(os.tmpdir(), `athena_zs_out_${unique}.mp3`);

  try {
    await fs.promises.writeFile(tmpIn, inputBuffer);
    await new Promise((resolve, reject) => {
      const args = ['-y', '-i', tmpIn];
      if (filterChain) {
        args.push('-af', filterChain);
      }
      args.push('-codec:a', 'libmp3lame', '-b:a', '192k', '-ar', '44100', '-ac', '1', tmpOut);

      const proc = spawn(ffmpegPath, args, { windowsHide: true });
      let stderr = '';
      proc.stderr?.on('data', chunk => {
        if (stderr.length < 2000) stderr += chunk.toString();
      });
      proc.on('error', reject);
      proc.on('close', code => {
        if (code === 0) resolve();
        else reject(new Error(`ffmpeg exited with code ${code}: ${stderr.slice(-300)}`));
      });
    });

    const outBuf = await fs.promises.readFile(tmpOut);
    return outBuf.length > 0 ? outBuf : inputBuffer;
  } finally {
    fs.promises.unlink(tmpIn).catch(() => {});
    fs.promises.unlink(tmpOut).catch(() => {});
  }
}

function resolveZeroShotRefSource(voice, options = {}) {
  const candidates = [options?.zeroShotRef, voice?.zeroShotRef, voice?.zeroShotFallbackRef].filter(Boolean);
  for (const relOrAbs of candidates) {
    const resolved = path.isAbsolute(relOrAbs) ? relOrAbs : path.resolve(process.cwd(), relOrAbs);
    if (fs.existsSync(resolved)) {
      return { type: 'file', target: resolved };
    }
  }

  const remoteUrl = voice?.zeroShotRefUrlEnv ? process.env[voice.zeroShotRefUrlEnv] : null;
  if (remoteUrl && /^https?:\/\//i.test(remoteUrl.trim())) {
    return { type: 'url', target: remoteUrl.trim() };
  }
  return null;
}

async function getGradioSpaceClient(spaceId, hfToken, timeoutMs) {
  const cacheKey = `${spaceId}:${hfToken ? 'auth' : 'anon'}`;
  if (!zeroGpuClientCache.has(cacheKey)) {
    const connectPromise = Client.connect(spaceId, hfToken ? { token: hfToken } : undefined).catch(err => {
      zeroGpuClientCache.delete(cacheKey);
      throw err;
    });
    zeroGpuClientCache.set(cacheKey, connectPromise);
  }
  try {
    return await withTimeout(zeroGpuClientCache.get(cacheKey), timeoutMs, `Connect ${spaceId}`);
  } catch (err) {
    zeroGpuClientCache.delete(cacheKey);
    throw err;
  }
}

async function generateZeroShotCloneAudio(text, voice, options = {}) {
  const refSource = resolveZeroShotRefSource(voice, options);
  if (!refSource) return null;

  const isContro = options?.mode === 'contro';
  const hfToken = process.env.HF_TOKEN || process.env.HUGGINGFACE_TOKEN || null;
  const cleanPrompt = text.slice(0, 420).trim();
  if (!cleanPrompt) return null;

  const overallDeadline = Date.now() + (options?.zeroShotTimeoutMs || 24000);
  const now = Date.now();

  for (const provider of ZERO_SHOT_PROVIDERS) {
    const cooldownUntil = zeroGpuCooldowns.get(provider.id) || 0;
    if (now < cooldownUntil) continue;

    const remainingMs = overallDeadline - Date.now();
    if (remainingMs < 6000) break;
    const stepTimeout = Math.min(provider.timeoutMs, remainingMs);

    try {
      const client = await getGradioSpaceClient(provider.id, hfToken, Math.min(stepTimeout, 12000));
      const refHandle = handle_file(refSource.target);
      const args = provider.buildArgs(cleanPrompt, refHandle, isContro);
      const result = await withTimeout(
        client.predict(provider.endpoint, args),
        stepTimeout,
        `Predict ${provider.id}`
      );

      const first = Array.isArray(result?.data) ? result.data[0] : result?.data;
      const audioUrl = typeof first === 'string' ? first : (first?.url || first?.value?.url || null);
      if (!audioUrl) {
        throw new Error(`No audio URL returned by ${provider.id}`);
      }

      const isHfHost = /^https:\/\/[^/]*\.(hf\.space|huggingface\.co)(\/|$)/i.test(audioUrl);
      const dlHeaders = hfToken && isHfHost ? { Authorization: `Bearer ${hfToken}` } : undefined;
      const dlRes = await withTimeout(fetch(audioUrl, dlHeaders ? { headers: dlHeaders } : undefined), 10000, `Download ${provider.id}`);
      if (!dlRes.ok) {
        throw new Error(`Audio download HTTP ${dlRes.status} from ${provider.id}`);
      }

      const rawBuf = Buffer.from(await dlRes.arrayBuffer());
      if (rawBuf.length < 1000) {
        throw new Error(`Audio payload too small (${rawBuf.length}B) from ${provider.id}`);
      }

      const ext = /\.mp3(\?|$)/i.test(audioUrl) ? 'mp3' : (/\.ogg(\?|$)/i.test(audioUrl) ? 'ogg' : 'wav');
      const filterChain = isContro
        ? (voice?.zeroShotControFilter || 'atempo=1.22,highpass=f=85,acompressor=threshold=-15dB:ratio=2.5:attack=18:release=90,alimiter=limit=0.95')
        : (voice?.zeroShotMasterFilter || null);
      return await transcodeAudioBufferToMp3(rawBuf, ext, filterChain);
    } catch (err) {
      const msg = typeof err === 'string'
        ? err
        : (err?.message || err?.title || err?.detail || (typeof err === 'object' ? JSON.stringify(err) : String(err)));
      const isHardError = /503|runtime|config|not found|404/i.test(msg);
      const isQuotaOrLoad = /zerogpu|quota|limit|429|rate|queue|capacity|exceeded|timed out/i.test(msg);
      if (isHardError || isQuotaOrLoad) {
        zeroGpuCooldowns.set(provider.id, Date.now() + (isHardError ? 300000 : 120000));
      }
      if (/connect|timed out|503|socket|econnreset/i.test(msg)) {
        const cacheKey = `${provider.id}:${hfToken ? 'auth' : 'anon'}`;
        zeroGpuClientCache.delete(cacheKey);
      }
      console.warn(`[ttsVoiceEngine] Zero-shot (${provider.id}) fallback notice:`, msg);
    }
  }

  return null;
}

async function generateElevenLabsAudio(text, voice, options = {}) {
  const apiKey = process.env.ELEVENLABS_API_KEY || process.env.AI_VOICE_API_KEY || DEFAULT_ELEVENLABS_KEY;
  if (!apiKey) return null;

  const isContro = options?.mode === 'contro';
  const targetVoiceId = options?.overrideElevenVoiceId || options?.clonedVoiceId || voice?.elevenLabsVoiceId || (voice?.preferNeuralVoice ? null : 'ErXwobaYiN019PkySvjV');
  if (!targetVoiceId) return null;

  const modelId = (options?.clonedVoiceId || options?.overrideElevenVoiceId)
    ? (voice?.elevenLabsModel || 'eleven_multilingual_v2')
    : (voice?.elevenLabsModel || 'eleven_flash_v2_5');
  const voiceSettings = isContro
    ? (options?.overrideElevenVoiceId
        ? { stability: 0.36, similarity_boost: 0.82, style: 0.35, use_speaker_boost: true, speed: 1.2 }
        : { stability: 0.35, similarity_boost: 0.88, style: 0.45, use_speaker_boost: true, speed: 1.2 })
    : (options?.overrideElevenVoiceId && voice?.fallbackElevenSettings
        ? { ...voice.fallbackElevenSettings }
        : (options?.clonedVoiceId
            ? { stability: 0.42, similarity_boost: 0.9, style: 0.25, use_speaker_boost: true }
            : { stability: 0.5, similarity_boost: 0.85 }));

  const response = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${targetVoiceId}`, {
    method: 'POST',
    headers: {
      'xi-api-key': apiKey,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      text: text.slice(0, 500).trim(),
      model_id: modelId,
      voice_settings: voiceSettings
    })
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(`ElevenLabs API ${response.status}: ${errText}`);
  }

  return Buffer.from(await response.arrayBuffer());
}

async function convertL16PcmToMp3(pcmBuffer, sampleRate = 24000, filterString = '') {
  const tmpId = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const tmpIn = path.join(os.tmpdir(), `tts_pcm_in_${tmpId}.pcm`);
  const tmpOut = path.join(os.tmpdir(), `tts_pcm_out_${tmpId}.mp3`);

  try {
    await fs.promises.writeFile(tmpIn, pcmBuffer);
    const args = ['-y', '-f', 's16le', '-ar', String(sampleRate), '-ac', '1', '-i', tmpIn];
    if (filterString) args.push('-af', filterString);
    args.push('-b:a', '128k', tmpOut);

    await new Promise((resolve, reject) => {
      const proc = spawn(ffmpegPath, args);
      const timer = setTimeout(() => {
        try { proc.kill(); } catch {}
        reject(new Error('PCM conversion timeout'));
      }, 8000);

      proc.on('close', (code) => {
        clearTimeout(timer);
        code === 0 ? resolve() : reject(new Error('PCM convert exited ' + code));
      });
      proc.on('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });

    if (fs.existsSync(tmpOut)) {
      return await fs.promises.readFile(tmpOut);
    }
    throw new Error('Missing converted MP3 output');
  } finally {
    try { await fs.promises.unlink(tmpIn); } catch {}
    try { await fs.promises.unlink(tmpOut); } catch {}
  }
}

/**
 * Synthesizes expressive generative speech using Gemini 2.5 Flash TTS with style conditioning.
 */
async function generateGeminiTtsAudio(text, voice, options = {}) {
  const geminiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || process.env.GEMINI_KEY;
  if (!geminiKey || !voice?.geminiVoice) return null;
  if (Date.now() < geminiTtsCooldownUntil) return null;

  const isContro = options?.mode === 'contro';
  const stylePrompt = (isContro ? voice.geminiControStyle : voice.geminiStyle) ||
    'Speak clearly and naturally in a conversational human tone.';

  const promptText = `${stylePrompt}\n\nSpeak strictly and only this exact text verbatim without reading instructions or adding extra commentary:\n${text}`;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 14000);
  let res;
  try {
    res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-preview-tts:generateContent?key=${geminiKey}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: promptText }] }],
        generationConfig: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: voice.geminiVoice }
            }
          }
        }
      }),
      signal: controller.signal
    });
  } finally {
    clearTimeout(timeoutId);
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    if (res.status === 429) {
      const secMatch = errText.match(/retry in (\d+(?:\.\d+)?)s/i);
      const waitMs = secMatch ? Math.min(120_000, Math.ceil(Number(secMatch[1]) * 1000)) : 45_000;
      geminiTtsCooldownUntil = Date.now() + waitMs;
    }
    throw new Error(`Gemini TTS ${res.status}: ${errText.slice(0, 220)}`);
  }

  const data = await res.json().catch(() => null);
  const inline = data?.candidates?.[0]?.content?.parts?.[0]?.inlineData;
  if (!inline?.data) {
    throw new Error('Gemini TTS returned no inline audio payload');
  }

  const srMatch = String(inline.mimeType || '').match(/rate=(\d+)/i);
  const sampleRate = srMatch ? Number(srMatch[1]) : 24000;
  const pcmBuffer = Buffer.from(inline.data, 'base64');
  if (!pcmBuffer.length) {
    throw new Error('Gemini TTS returned empty PCM buffer');
  }

  const filterStr = isContro ? CONTRO_RAP_GEMINI_FILTER : (voice.filter || '');
  return await convertL16PcmToMp3(pcmBuffer, sampleRate, filterStr);
}

/**
 * Synthesizes audio using Microsoft Edge Neural Speech engine with isolated per-request clients.
 */
async function generateMsEdgeAudio(text, voice, customLang = 'en', options = {}) {
  const tts = new MsEdgeTTS();
  const isContro = options?.mode === 'contro';
  const neuralVoice = voice?.neuralVoice || (customLang === 'en-IN' ? 'en-IN-PrabhatNeural' : 'en-US-JennyNeural');
  await tts.setMetadata(neuralVoice, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);

  const prosodyOptions = {
    pitch: isContro ? '+3Hz' : (voice?.pitch || '+0Hz'),
    rate: isContro ? '+52%' : (voice?.rate || '+0%')
  };

  const { audioStream } = tts.toStream(text, prosodyOptions);
  const chunks = [];

  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error('MsEdgeTTS audio stream timeout'));
    }, 6000);

    audioStream.on('data', chunk => chunks.push(chunk));
    audioStream.on('end', () => {
      clearTimeout(timer);
      resolve(Buffer.concat(chunks));
    });
    audioStream.on('error', err => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

/**
 * Secondary fallback using Google Translate TTS.
 */
async function generateGoogleTtsAudio(text, lang = 'en') {
  const cleanText = text.slice(0, 200).trim();
  const url = `https://translate.google.com/translate_tts?ie=UTF-8&q=${encodeURIComponent(cleanText)}&tl=${encodeURIComponent(lang)}&client=tw-ob`;

  const response = await fetch(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
    }
  });

  if (!response.ok) {
    throw new Error(`Google TTS returned status ${response.status}`);
  }

  return Buffer.from(await response.arrayBuffer());
}

/**
 * Generates speech audio buffer for specified text, voice profile, and delivery mode ('normal' | 'contro').
 * Automatically utilizes ElevenLabs Flash v2.5 AI Voice Cloning with fallback to Neural Speech.
 */
export async function generateVoiceAudio(text, voiceOrCode, customLang = 'en', options = {}) {
  const voice = typeof voiceOrCode === 'object' ? voiceOrCode : resolveVoice(voiceOrCode);
  const isContro = options?.mode === 'contro';
  const preparedText = isContro ? formatControRapText(text) : String(text || '');
  const cleanText = preparedText.slice(0, 500).trim();
  if (!cleanText) throw new Error('Empty TTS text prompt');

  const composeFilter = (rapFilter, useClonedMaster = false) => {
    const parts = [];
    const baseFilter = useClonedMaster && voice?.clonedMasterFilter ? voice.clonedMasterFilter : voice?.filter;
    if (baseFilter) parts.push(baseFilter);
    if (isContro && rapFilter) parts.push(rapFilter);
    return parts.join(',');
  };

  let rawBuffer = null;

  // 1. Explicit ElevenLabs Clone / Direct ElevenLabs Voices
  const hasExplicitClone = Boolean(options?.clonedVoiceId || voice?.elevenLabsVoiceId);
  const shouldTryElevenFirst = hasExplicitClone || (!voice?.geminiVoice && !voice?.preferNeuralVoice && !voice?.zeroShotRef);
  if (shouldTryElevenFirst) {
    try {
      rawBuffer = await generateElevenLabsAudio(cleanText, voice, options);
      if (rawBuffer && rawBuffer.length > 0) {
        const useCloned = Boolean(options?.clonedVoiceId || (voice?.elevenLabsVoiceId && voice?.clonedMasterFilter));
        const composite = composeFilter(CONTRO_RAP_ELEVEN_FILTER, useCloned);
        return composite ? await applyAudioFilter(rawBuffer, composite) : rawBuffer;
      }
    } catch (err) {
      console.warn('[ttsVoiceEngine] ElevenLabs synthesis notice:', err.message);
    }
  }

  // 2. Zero-Shot Exact Neural Voice Clone (Gradio Chatterbox / Chatterbox-Turbo / Qwen3-TTS)
  const hasZeroShotRef = Boolean(options?.zeroShotRef || voice?.zeroShotRef);
  if (hasZeroShotRef && !options?.skipZeroShot && process.env.NARUTO_ASEEM_PREFER_ZERO_SHOT !== 'false') {
    try {
      const clonedMp3 = await generateZeroShotCloneAudio(cleanText, voice, options);
      if (clonedMp3 && clonedMp3.length > 0) {
        return clonedMp3;
      }
    } catch (err) {
      console.warn('[ttsVoiceEngine] Zero-shot clone notice (falling back):', err.message);
    }
  }

  // 3. Gemini 2.5 Flash Generative TTS (authentic style-steered voices like Naruto Aseem)
  if (voice?.geminiVoice && !options?.skipGemini && Date.now() >= geminiTtsCooldownUntil) {
    try {
      const gemMp3 = await generateGeminiTtsAudio(cleanText, voice, options);
      if (gemMp3 && gemMp3.length > 0) {
        return gemMp3;
      }
    } catch (err) {
      if (Date.now() >= geminiTtsCooldownUntil && /429|resource_exhausted|quota|rate|limit/i.test(err?.message || '')) {
        geminiTtsCooldownUntil = Date.now() + 90000;
      }
      console.warn('[ttsVoiceEngine] Gemini TTS notice (falling back):', err.message);
    }
  }

  // 4. ElevenLabs Human Multilingual Fallback (avoids robotic Edge neural when ZeroGPU & Gemini hit quotas)
  if (voice?.fallbackElevenVoiceId) {
    try {
      const fallbackBuf = await generateElevenLabsAudio(cleanText, voice, {
        ...options,
        overrideElevenVoiceId: voice.fallbackElevenVoiceId
      });
      if (fallbackBuf && fallbackBuf.length > 0) {
        const fallbackFilter = options?.mode === 'contro'
          ? (voice?.fallbackElevenControFilter || CONTRO_RAP_ELEVEN_FILTER)
          : (voice?.fallbackElevenFilter || voice?.clonedMasterFilter || null);
        return fallbackFilter ? await applyAudioFilter(fallbackBuf, fallbackFilter) : fallbackBuf;
      }
    } catch (err) {
      console.warn('[ttsVoiceEngine] ElevenLabs multilingual fallback notice:', err.message);
    }
  }

  // 5. Microsoft Edge Neural Speech
  let usedEdge = false;
  try {
    rawBuffer = await generateMsEdgeAudio(cleanText, voice, customLang, options);
    usedEdge = true;
  } catch (err) {
    // Graceful fallback to Google TTS when Edge TTS encounters WebSocket issues
    const hasTamilScript = /[\u0B80-\u0BFF]/.test(cleanText);
    const fallbackLang = hasTamilScript ? 'ta' : (voice?.baseLang || customLang || 'en');
    try {
      rawBuffer = await generateGoogleTtsAudio(cleanText, fallbackLang);
    } catch (gErr) {
      console.warn('[ttsVoiceEngine] Google TTS fallback error:', gErr.message);
      throw gErr;
    }
  }

  const fallbackFilter = composeFilter(usedEdge ? CONTRO_RAP_EDGE_FILTER : CONTRO_RAP_ELEVEN_FILTER, false);
  if (fallbackFilter && rawBuffer) {
    return await applyAudioFilter(rawBuffer, fallbackFilter);
  }

  return rawBuffer;
}

/**
 * Builds a structured Components V2 container listing all celebrity and character voices without native emojis.
 */
export function buildVoiceListContainer(prefix = '!') {
  const categories = {};
  for (const v of Object.values(CELEBRITY_VOICES)) {
    if (!categories[v.category]) categories[v.category] = [];
    categories[v.category].push(v);
  }

  const sections = [];
  for (const [catName, voices] of Object.entries(categories)) {
    let catContent = `### **${catName}**\n`;
    for (const v of voices) {
      catContent += `-# ${BULLET_EMOJI} **${v.name}** (\`${v.id}\`): *${v.description}*\n`;
    }
    sections.push(catContent.trim());
  }

  return {
    type: 17,
    components: [
      {
        type: 10,
        content:
          `# Athena Voice Studio // Celebrity & Neural Roster | <a:03_tick_circle:1565665642084827206>\n` +
          `-# High-fidelity AI speech synthesis powered by ElevenLabs Flash v2.5 & Neural Voice Modeling.\n\n` +
          `> -# **__Engine Status:__** \`ElevenLabs Flash v2.5 AI Engine (Active)\`\n` +
          `> -# **__How to Set Your Voice:__** \`${prefix}ttsvoice <name>\` or \`${prefix}tts voice <name>\` (e.g. \`${prefix}ttsvoice naruto aseem\`)\n` +
          `> -# **__On-The-Fly Speech:__** \`${prefix}tts <name> <message>\` (e.g. \`${prefix}tts naruto aseem Hello everyone!\`)\n` +
          `> -# **__Contro Mode (Fast Rap):__** \`${prefix}tts contro <prompt>\` or \`${prefix}tts mode contro\`\n` +
          `> -# **__Bind Cloned ElevenLabs ID:__** \`${prefix}tts clone narutoaseem\` or \`${prefix}tts setvoiceid narutoaseem <id>\`\n` +
          `> -# **__Reset to Default:__** \`${prefix}ttsvoice default\` or \`${prefix}tts voice default\``
      },
      { type: 14, divider: true },
      {
        type: 10,
        content: sections.join('\n\n')
      },
      { type: 14, divider: true },
      {
        type: 10,
        content: `-# Athena Prime Audio Engine • ElevenLabs Neural Real-Time Voice Broadcast`
      }
    ]
  };
}
