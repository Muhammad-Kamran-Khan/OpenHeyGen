/** Gemini TTS adapter.
 * Docs read 2026-12-29: https://ai.google.dev/gemini-api/docs/speech-generation
 * Pricing read 2026-12-29: https://ai.google.dev/gemini-api/docs/pricing
 */
import type { ProviderAdapter, RunContext, Voice, VoiceStage } from '@openheygen/contracts';
import {
  at,
  checked,
  createClient,
  secretFrom,
  setting,
  submit,
  textAt,
  type Client,
} from '../http.ts';

const ID = 'gemini-tts';
const NAME = 'Gemini TTS';
const MODEL = 'gemini-2.5-flash-preview-tts';
const MAX_CHARS = 5000;
const BASE = 'https://generativelanguage.googleapis.com';

const VOICE_NAMES = [
  'Zephyr', 'Puck', 'Charon', 'Kore', 'Fenrir', 'Leda', 'Orus', 'Aoede',
  'Callirrhoe', 'Autonoe', 'Enceladus', 'Iapetus', 'Umbriel', 'Algieba',
  'Despina', 'Erinome', 'Algenib', 'Rasalgethi', 'Laomedeia', 'Achernar',
  'Alnilam', 'Schedar', 'Gacrux', 'Pulcherrima', 'Achird', 'Zubenelgenubi',
  'Vindemiatrix', 'Sadachbia', 'Sadaltager', 'Sulafat',
] as const;

const VOICES: Voice[] = VOICE_NAMES.map((name) => ({
  id: name,
  name,
  language: 'Multilingual',
  description: 'Gemini prebuilt voice',
}));

function connect(ctx: RunContext): Client {
  const key = secretFrom(ctx, 'apiKey', ID, NAME);
  return createClient({
    id: ID,
    name: NAME,
    ctx,
    base: BASE,
    headers: { 'x-goog-api-key': key },
    secret: key,
    detail: (b) => textAt(b, 'error.message') ?? textAt(b, 'message'),
    explain: (_status, b) => {
      const status = textAt(b, 'error.status') ?? textAt(b, 'status') ?? '';
      if (/RESOURCE_EXHAUSTED|rateLimitExceeded/i.test(status)) {
        return {
          code: 'rate-limit',
          message: `${NAME} is getting too many requests. Wait a minute, then try again.`,
        };
      }
      if (/INVALID_ARGUMENT/i.test(status)) {
        return {
          code: 'invalid-input',
          message: `${NAME} could not use this voice or script. Check your choices in AI sources.`,
        };
      }
      return undefined;
    },
  });
}

function modelOf(ctx: RunContext): string {
  return setting(ctx, 'model', MODEL);
}

function toBytes(base64: string): Uint8Array | undefined {
  try {
    return Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  } catch {
    return undefined;
  }
}

function rateOf(mimeType: string): number {
  const match = /rate=(\d+)/i.exec(mimeType);
  return match ? Number(match[1]) : 24_000;
}

/** Wraps the 16-bit mono PCM Gemini returns in a WAV container the browser can play. */
function wav(pcm: Uint8Array, sampleRate: number): Blob {
  const header = new ArrayBuffer(44);
  const view = new DataView(header);
  const write = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) {
      view.setUint8(offset + i, text.charCodeAt(i));
    }
  };
  const dataSize = pcm.byteLength;
  write(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  write(8, 'WAVE');
  write(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  write(36, 'data');
  view.setUint32(40, dataSize, true);
  const pcmBuffer = new ArrayBuffer(pcm.byteLength);
  new Uint8Array(pcmBuffer).set(pcm);
  return new Blob([header, pcmBuffer], { type: 'audio/wav' });
}

function audioOf(reply: unknown): Blob | undefined {
  const parts = at(reply, 'candidates.0.content.parts');
  if (!Array.isArray(parts)) return undefined;
  for (const part of parts) {
    const data = textAt(part, 'inlineData.data');
    if (!data) continue;
    const mime = textAt(part, 'inlineData.mimeType') ?? 'audio/L16;codec=pcm;rate=24000';
    const pcm = toBytes(data);
    if (!pcm?.byteLength) return undefined;
    return wav(pcm, rateOf(mime));
  }
  return undefined;
}

const voice: VoiceStage = {
  maxChars: MAX_CHARS,
  speed: { min: 1, max: 1 },

  async listVoices() {
    return VOICES;
  },

  async speak({ text, voiceId, speed }, ctx) {
    const c = connect(ctx);
    const model = modelOf(ctx);

    if (!text.trim()) {
      throw c.fail('invalid-input', 'Write a script first.');
    }
    if (text.length > MAX_CHARS) {
      throw c.fail(
        'invalid-input',
        `Shorten the script to ${MAX_CHARS} characters. It has ${text.length}.`,
      );
    }
    if (speed !== 1) {
      throw c.fail('invalid-input', `${NAME} speaks at normal speed. Set the speed to 1.`);
    }

    const chosen = VOICE_NAMES.find((name) => name === voiceId);
    if (!chosen) {
      throw c.fail('invalid-input', `${NAME} does not have this voice. Choose another one.`);
    }

    ctx.onProgress?.({ phase: 'running' });

    const reply = await submit(ctx, ID, NAME, () =>
      c.post(`/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
        contents: [{ parts: [{ text }] }],
        generationConfig: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: { prebuiltVoiceConfig: { voiceName: chosen } },
          },
        },
      }),
    );

    const audio = audioOf(reply);
    if (!audio) {
      throw c.fail('unknown', `${NAME} sent no usable audio. Try again.`);
    }
    return { audio };
  },

  estimate: () => ({
    usd: null,
    note: 'Paid-tier costs depend on input text tokens and generated audio tokens. Free-tier availability and quotas depend on your project. Check current Gemini API pricing and limits.',
  }),
};

export const geminiTts: ProviderAdapter = {
  manifest: {
    id: ID,
    name: NAME,
    location: 'remote',
    stages: ['voice'],
    worksInBrowser: true,
    tagline: 'Multilingual voices from Google Gemini, with a free tier in AI Studio.',
    credentials: [
      {
        key: 'apiKey',
        label: 'API key',
        secret: true,
        required: true,
        help: 'Create a key in Google AI Studio. Enable the Gemini API and set a quota you are comfortable with.',
      },
      {
        key: 'model',
        label: 'Model',
        secret: false,
        required: false,
        defaultValue: MODEL,
        placeholder: MODEL,
        help: 'Flash is cheaper and faster; Pro is slower and costs more.',
      },
    ],
    dataSent:
      'Your script and the chosen voice name go to Google Gemini. Photos are not sent. Audio is generated by Gemini and returned to your browser.',
    keyUrl: 'https://aistudio.google.com/apikey',
    docsUrl: 'https://ai.google.dev/gemini-api/docs/speech-generation',
  },

  check: (ctx) =>
    checked(async () => {
      const c = connect(ctx);
      const model = modelOf(ctx);
      await c.get(`/v1beta/models/${encodeURIComponent(model)}`);
      return 'The key works. This does not check your quota.';
    }),

  notices: () => [
    'Gemini TTS bills per token. Check your Google AI Studio quota before a long script.',
  ],

  voice,
};
