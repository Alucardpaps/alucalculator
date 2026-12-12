/**
 * Supertonic 3 text-to-speech in the browser (onnxruntime-web, WebGPU with WASM fallback).
 * The visitor's device synthesises the AeGiS voice; nothing is sent to a server.
 *
 * Port of the official browser demo (web/helper.js) of https://github.com/supertone-oss-archive/supertonic
 *   MIT License — Copyright (c) 2025 Supertone Inc.
 * Model weights: Supertone/supertonic-3 on Hugging Face, BigScience OpenRAIL-M (use-based
 * restrictions; attribution; generated audio must be disclosed as machine generated — the UI does).
 * Pipeline: duration predictor → text encoder → flow-matching vector estimator (N steps) → vocoder.
 * Scientific Tier: published model; deterministic apart from the Gaussian start noise.
 *
 * Changes from the demo: typed arrays instead of nested JS arrays, one shared loader with
 * download progress and Cache Storage (the ~400 MB of weights are fetched once), no console output.
 */

import type * as OrtNS from 'onnxruntime-web';

export const SUPERTONIC_REPO = 'https://huggingface.co/Supertone/supertonic-3/resolve/main';
export const SUPERTONIC_LICENSE_URL = 'https://huggingface.co/Supertone/supertonic-3/blob/main/LICENSE';
export const SUPERTONIC_VOICES = ['F1', 'F2', 'F3', 'F4', 'F5', 'M1', 'M2', 'M3', 'M4', 'M5'] as const;
export type SupertonicVoice = (typeof SUPERTONIC_VOICES)[number];
export const SUPERTONIC_LANGS = ['en', 'ko', 'ja', 'ar', 'bg', 'cs', 'da', 'de', 'el', 'es', 'et', 'fi', 'fr', 'hi', 'hr', 'hu', 'id', 'it', 'lt', 'lv', 'nl', 'pl', 'pt', 'ro', 'ru', 'sk', 'sl', 'sv', 'tr', 'uk', 'vi'] as const;
/** approximate total download, shown before the visitor agrees */
export const SUPERTONIC_DOWNLOAD_MB = 402;

const MODELS = ['duration_predictor', 'text_encoder', 'vector_estimator', 'vocoder'] as const;
const CACHE = 'aegis-supertonic-3-v1';
const ORT_CDN = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.23.2/dist/';

interface Cfgs { ae: { sample_rate: number; base_chunk_size: number }; ttl: { chunk_compress_factor: number; latent_dim: number } }
interface Style { ttl: OrtNS.Tensor; dp: OrtNS.Tensor }

// ── text (port of UnicodeProcessor.preprocessText; Turkish letters survive NFKD as base + combining mark, as upstream) ──
const EMOJI = /[\u{1F600}-\u{1F64F}\u{1F300}-\u{1F5FF}\u{1F680}-\u{1F6FF}\u{1F700}-\u{1F77F}\u{1F780}-\u{1F7FF}\u{1F800}-\u{1F8FF}\u{1F900}-\u{1F9FF}\u{1FA00}-\u{1FA6F}\u{1FA70}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{1F1E6}-\u{1F1FF}]+/gu;
const REPL: [string, string][] = [['–', '-'], ['‑', '-'], ['—', '-'], ['_', ' '], ['“', '"'], ['”', '"'], ['‘', "'"], ['’', "'"], ['´', "'"], ['`', "'"], ['[', ' '], [']', ' '], ['|', ' '], ['/', ' '], ['#', ' '], ['→', ' '], ['←', ' ']];

export function preprocessText(text: string, lang: string): string {
  let t = text.normalize('NFKD').replace(EMOJI, '');
  for (const [k, v] of REPL) t = t.replaceAll(k, v);
  t = t.replace(/[♥☆♡©\\]/g, '');
  t = t.replaceAll('@', ' at ').replaceAll('e.g.,', 'for example, ').replaceAll('i.e.,', 'that is, ');
  t = t.replace(/ ,/g, ',').replace(/ \./g, '.').replace(/ !/g, '!').replace(/ \?/g, '?').replace(/ ;/g, ';').replace(/ :/g, ':').replace(/ '/g, "'");
  while (t.includes('""')) t = t.replace('""', '"');
  while (t.includes("''")) t = t.replace("''", "'");
  t = t.replace(/\s+/g, ' ').trim();
  if (!/[.!?;:,'")\]}…。」』】>》»]$/.test(t)) t += '.';
  const l = (SUPERTONIC_LANGS as readonly string[]).includes(lang) ? lang : 'na';
  return `<${l}>${t}</${l}>`;
}

/** Sentence chunks of at most `maxLen` characters (port of chunkText). */
export function chunkText(text: string, maxLen = 300): string[] {
  const chunks: string[] = [];
  for (const para of text.trim().split(/\n\s*\n+/).map((p) => p.trim()).filter(Boolean)) {
    const sentences = para.split(/(?<!Mr\.|Mrs\.|Ms\.|Dr\.|Prof\.|Sr\.|Jr\.|etc\.|e\.g\.|i\.e\.|vs\.|Inc\.|Ltd\.|Co\.|Corp\.|St\.)(?<!\b[A-Z]\.)(?<=[.!?])\s+/);
    let cur = '';
    for (const s of sentences) {
      if (cur.length + s.length + 1 <= maxLen) cur += (cur ? ' ' : '') + s;
      else { if (cur) chunks.push(cur.trim()); cur = s; }
    }
    if (cur) chunks.push(cur.trim());
  }
  return chunks;
}

// ── loading ──
async function cachedBytes(url: string, onBytes?: (n: number) => void): Promise<ArrayBuffer> {
  const cache = typeof caches !== 'undefined' ? await caches.open(CACHE).catch(() => null) : null;
  const hit = cache ? await cache.match(url) : undefined;
  if (hit) { const b = await hit.arrayBuffer(); onBytes?.(b.byteLength); return b; }
  const res = await fetch(url);
  if (!res.ok || !res.body) throw new Error(`Supertonic download failed: ${res.status}`);
  const reader = res.body.getReader();
  const parts: Uint8Array[] = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    n += value.byteLength;
    onBytes?.(value.byteLength);
  }
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.byteLength; }
  if (cache) await cache.put(url, new Response(out.slice().buffer)).catch(() => undefined);
  return out.buffer;
}

export interface SupertonicEngine {
  sampleRate: number;
  synthesize: (text: string, lang: string, voice: SupertonicVoice, opts?: { steps?: number; speed?: number }) => Promise<Float32Array>;
  backend: 'webgpu' | 'wasm';
}

let enginePromise: Promise<SupertonicEngine> | null = null;

/** True when the weights were downloaded before (no large download needed). */
export async function supertonicCached(): Promise<boolean> {
  if (typeof caches === 'undefined') return false;
  const c = await caches.open(CACHE).catch(() => null);
  return !!(c && (await c.match(`${SUPERTONIC_REPO}/onnx/vector_estimator.onnx`)));
}

/** Load once (downloads ~400 MB the first time, then from Cache Storage). `onProgress` gets 0…1. */
export function loadSupertonic(onProgress?: (f: number) => void): Promise<SupertonicEngine> {
  if (!enginePromise) enginePromise = load(onProgress).catch((e) => { enginePromise = null; throw e; });
  return enginePromise;
}

async function load(onProgress?: (f: number) => void): Promise<SupertonicEngine> {
  const ort = await import('onnxruntime-web');
  ort.env.wasm.wasmPaths = ORT_CDN;
  ort.env.wasm.numThreads = typeof crossOriginIsolated !== 'undefined' && crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 2) : 1;
  const total = SUPERTONIC_DOWNLOAD_MB * 1024 * 1024;
  let got = 0;
  const tick = (n: number) => { got += n; onProgress?.(Math.min(0.99, got / total)); };
  const base = `${SUPERTONIC_REPO}/onnx`;
  const cfgs = JSON.parse(new TextDecoder().decode(await cachedBytes(`${base}/tts.json`, tick))) as Cfgs;
  const indexer = JSON.parse(new TextDecoder().decode(await cachedBytes(`${base}/unicode_indexer.json`, tick))) as number[];
  const bytes: ArrayBuffer[] = [];
  for (const m of MODELS) bytes.push(await cachedBytes(`${base}/${m}.onnx`, tick));
  let backend: 'webgpu' | 'wasm' = 'wasm';
  let sessions: OrtNS.InferenceSession[];
  const create = (ep: string[]) => Promise.all(bytes.map((b) => ort.InferenceSession.create(new Uint8Array(b), { executionProviders: ep, graphOptimizationLevel: 'all' })));
  try {
    if (!('gpu' in navigator)) throw new Error('no webgpu');
    sessions = await create(['webgpu']);
    backend = 'webgpu';
  } catch {
    sessions = await create(['wasm']);
  }
  const [dp, enc, est, voc] = sessions;
  const styles = new Map<SupertonicVoice, Style>();
  const styleOf = async (v: SupertonicVoice): Promise<Style> => {
    const hit = styles.get(v);
    if (hit) return hit;
    const j = JSON.parse(new TextDecoder().decode(await cachedBytes(`${SUPERTONIC_REPO}/voice_styles/${v}.json`))) as {
      style_ttl: { dims: number[]; data: unknown[] }; style_dp: { dims: number[]; data: unknown[] };
    };
    const t = (d: { dims: number[]; data: unknown[] }) => new ort.Tensor('float32', Float32Array.from((d.data as number[]).flat(Infinity) as number[]), d.dims);
    const st = { ttl: t(j.style_ttl), dp: t(j.style_dp) };
    styles.set(v, st);
    return st;
  };
  onProgress?.(1);

  const infer = async (text: string, lang: string, style: Style, steps: number, speed: number): Promise<Float32Array> => {
    const processed = preprocessText(text, lang);
    const L = [...processed].length;
    const ids = new BigInt64Array(L);
    let j = 0;
    for (const ch of processed) { const cp = ch.codePointAt(0)!; ids[j++] = BigInt(cp < indexer.length ? indexer[cp] : -1); }
    const idsT = new ort.Tensor('int64', ids, [1, L]);
    const maskT = new ort.Tensor('float32', new Float32Array(L).fill(1), [1, 1, L]);
    const dur = (await dp.run({ text_ids: idsT, style_dp: style.dp, text_mask: maskT })).duration.data as Float32Array;
    const seconds = dur[0] / speed;
    const emb = (await enc.run({ text_ids: idsT, style_ttl: style.ttl, text_mask: maskT })).text_emb;
    const sr = cfgs.ae.sample_rate;
    const chunk = cfgs.ae.base_chunk_size * cfgs.ttl.chunk_compress_factor;
    const wavLen = Math.floor(seconds * sr);
    const latLen = Math.floor((wavLen + chunk - 1) / chunk);
    const latDim = cfgs.ttl.latent_dim * cfgs.ttl.chunk_compress_factor;
    let xt = new Float32Array(latDim * latLen);
    for (let i = 0; i < xt.length; i++) {
      // Box-Muller (all frames valid for one sentence: the latent mask is all ones)
      const u1 = Math.max(1e-4, Math.random()), u2 = Math.random();
      xt[i] = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
    }
    const latMaskT = new ort.Tensor('float32', new Float32Array(latLen).fill(1), [1, 1, latLen]);
    const totalT = new ort.Tensor('float32', new Float32Array([steps]), [1]);
    for (let s = 0; s < steps; s++) {
      const out = await est.run({
        noisy_latent: new ort.Tensor('float32', xt, [1, latDim, latLen]),
        text_emb: emb, style_ttl: style.ttl, latent_mask: latMaskT, text_mask: maskT,
        current_step: new ort.Tensor('float32', new Float32Array([s]), [1]), total_step: totalT,
      });
      xt = new Float32Array(out.denoised_latent.data as Float32Array);
    }
    const wav = (await voc.run({ latent: new ort.Tensor('float32', xt, [1, latDim, latLen]) })).wav_tts.data as Float32Array;
    return wav.subarray(0, Math.min(wav.length, wavLen));
  };

  return {
    sampleRate: cfgs.ae.sample_rate,
    backend,
    synthesize: async (text, lang, voice, opts = {}) => {
      const style = await styleOf(voice);
      const steps = opts.steps ?? 8;
      const speed = opts.speed ?? 1.05;
      const parts = chunkText(text, lang === 'ko' || lang === 'ja' ? 120 : 300);
      const gap = new Float32Array(Math.floor(0.3 * cfgs.ae.sample_rate));
      const pcs: Float32Array[] = [];
      for (const [i, p] of parts.entries()) { if (i) pcs.push(gap); pcs.push(await infer(p, lang, style, steps, speed)); }
      const out = new Float32Array(pcs.reduce((n, p) => n + p.length, 0));
      let o = 0;
      for (const p of pcs) { out.set(p, o); o += p.length; }
      return out;
    },
  };
}

/** Play mono PCM through Web Audio; resolves when finished. */
export async function playPcm(pcm: Float32Array, sampleRate: number, signal?: { stopped: boolean }): Promise<void> {
  const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AC();
  const buf = ctx.createBuffer(1, pcm.length, sampleRate);
  buf.copyToChannel(new Float32Array(pcm), 0);
  const src = ctx.createBufferSource();
  src.buffer = buf;
  src.connect(ctx.destination);
  await new Promise<void>((resolve) => {
    src.onended = () => resolve();
    src.start();
    const poll = window.setInterval(() => { if (signal?.stopped) { src.stop(); window.clearInterval(poll); } }, 100);
    src.addEventListener('ended', () => window.clearInterval(poll));
  });
  await ctx.close().catch(() => undefined);
}
