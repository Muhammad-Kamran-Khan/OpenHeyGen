import { expect, it } from 'vitest';
import { geminiTts } from '../src/adapters/gemini-tts.ts';
import { context, failure, json, server, useFastClock } from './helpers.ts';

useFastClock();

const API = 'https://generativelanguage.googleapis.com';
const KEY = 'SECRET-gem';
const MODEL = 'gemini-2.5-flash-preview-tts';
const URL = `${API}/v1beta/models/${MODEL}:generateContent`;

// 480 bytes = 10 ms of 24 kHz, 16-bit mono PCM.
const pcm = btoa(String.fromCharCode(...new Uint8Array(480)));
const spoken = json({
  candidates: [
    {
      content: {
        parts: [
          {
            inlineData: {
              mimeType: 'audio/L16;codec=pcm;rate=24000',
              data: pcm,
            },
          },
        ],
      },
    },
  ],
});

const say = (reply: Response | Error, req = {}, creds = {}) => {
  const s = server({ [`POST ${API}/v1beta/models/`]: reply });
  const c = context(s.fetch, { apiKey: KEY, ...creds });
  return {
    ...s,
    ...c,
    run: geminiTts.voice!.speak(
      { text: 'Hi, you', voiceId: 'Kore', speed: 1, ...req },
      c.ctx,
    ),
  };
};

it('returns WAV audio and sends the voice name', async () => {
  const t = say(spoken);
  const r = await t.run;
  expect(r.audio.type).toBe('audio/wav');
  expect(r.audio.size).toBeGreaterThan(44);
  expect(t.calls[0]!.url).toBe(URL);
  expect(t.calls[0]!.headers.get('x-goog-api-key')).toBe(KEY);
  expect(t.calls[0]!.body).toMatchObject({
    contents: [{ parts: [{ text: 'Hi, you' }] }],
    generationConfig: {
      responseModalities: ['AUDIO'],
      speechConfig: {
        voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Kore' } },
      },
    },
  });
});

it('lists prebuilt voices', async () => {
  const voices = await geminiTts.voice!.listVoices(
    context(server({}).fetch, {}).ctx,
  );
  expect(voices.map((v) => v.id)).toContain('Kore');
  expect(voices.every((v) => v.language === 'Multilingual')).toBe(true);
});

it('refuses bad input before any call', async () => {
  for (const [req, creds] of [
    [{ text: '' }, {}],
    [{ text: 'x'.repeat(5001) }, {}],
    [{ speed: 2 }, {}],
    [{ voiceId: 'Nope' }, {}],
  ] as const) {
    const bad = say(spoken, req, creds);
    expect((await failure(bad.run)).code).toBe('invalid-input');
    expect(bad.calls).toEqual([]);
  }
});

it('reports a refused request with the vendor message', async () => {
  const bad = say(json({ error: { message: 'Voice not found' } }, 400));
  const e = await failure(bad.run);
  expect(e.code).toBe('invalid-input');
  expect(e.message).toContain('Voice not found');
});

it('checks the key with a GET and never puts the key in the URL', async () => {
  const s = server({
    'GET ': json({ name: 'models/gemini-2.5-flash-preview-tts' }),
  });
  const r = await geminiTts.check(
    context(s.fetch, { apiKey: KEY }).ctx,
  );
  expect(r.ok).toBe(true);
  expect(s.calls.every((c) => c.method === 'GET')).toBe(true);
  expect(s.calls.every((c) => !c.url.includes(KEY))).toBe(true);
});

it('asks for a missing key before any call', async () => {
  const s = server({});
  const r = await geminiTts.check(context(s.fetch, {}).ctx);
  expect(r).toMatchObject({
    ok: false,
    message: expect.stringMatching(/^Add your/) as string,
  });
  expect(s.calls).toEqual([]);
});
