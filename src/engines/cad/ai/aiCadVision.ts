/**
 * What the connected provider really receives for image / PDF attachments
 * (mirrors the per-provider formatting in src/lib/ai/providers.ts streamChat()).
 *
 * - anthropic: image blocks + native PDF document blocks.
 * - gemini: inline_data for images and PDFs.
 * - openai: image_url for images; PDFs only as the text tokens extracted in the browser.
 * - openrouter: image_url + PDF file part; whether the routed model reads images depends on it.
 * - puter: image_url; PDFs only as extracted text.
 * - ollama: base64 images, read only by vision models (llava, llama3.2-vision, …); PDFs as text.
 *
 * Model lists are Heuristic Tier (name patterns of known vision-capable models); when a
 * model is unknown the user is told that support depends on the model, never that it works.
 */

import type { ProviderId } from '@/lib/ai/providers';
import type { AiCadIssue } from './aiCadSchema';

export type VisionSupport = 'native' | 'model-dependent' | 'none';

export class AiCadUnsupportedInputError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'AiCadUnsupportedInputError';
    this.code = code;
  }
}

const OPENAI_VISION = /gpt-4o|gpt-4\.1|gpt-4-turbo|gpt-5|^o[134](?:-|$)|chatgpt-4o/i;
const GENERIC_VISION = /gemini|claude|gpt-4o|gpt-4\.1|gpt-5|vision|[-_]vl\b|vl[-:]|pixtral|llava|gemma-?3|qwen2\.5-?vl|minicpm-v|moondream|bakllava|grok-.*vision|llama-?3\.2-.*vision|llama-4/i;
const TEXT_ONLY = /deepseek(?!.*vl)|mistral-7b|llama-?3\.1|llama3\.1|qwen2\.5(?!-?vl)|codestral|coder/i;

export function imageSupport(provider: ProviderId, model: string): VisionSupport {
  const m = model || '';
  switch (provider) {
    case 'anthropic':
    case 'gemini':
      return 'native';
    case 'openai':
      return OPENAI_VISION.test(m) ? 'native' : 'none';
    case 'ollama':
      return GENERIC_VISION.test(m) ? 'native' : 'none';
    case 'openrouter':
    case 'puter':
      if (TEXT_ONLY.test(m)) return 'none';
      if (GENERIC_VISION.test(m)) return 'native';
      return 'model-dependent';
    default:
      return 'model-dependent';
  }
}

export function pdfMode(provider: ProviderId): 'native' | 'text-only' {
  return provider === 'anthropic' || provider === 'gemini' || provider === 'openrouter' ? 'native' : 'text-only';
}

export interface AttachmentPlan {
  blocking?: { code: string; message: string };
  notices: AiCadIssue[];
}

interface AttachmentLike {
  name: string;
  mimeType: string;
  extractedText?: string;
}

/** Decides before the call whether the attachments can be read, and what to tell the user. */
export function planAttachments(provider: ProviderId, model: string, attachments: AttachmentLike[], prompt = ''): AttachmentPlan {
  const notices: AiCadIssue[] = [];
  const images = attachments.filter((a) => a.mimeType.startsWith('image/'));
  const pdfs = attachments.filter((a) => a.mimeType === 'application/pdf' || a.name.toLowerCase().endsWith('.pdf'));

  if (images.length > 0) {
    const s = imageSupport(provider, model);
    if (s === 'none') {
      return {
        blocking: {
          code: 'vision-unsupported',
          message: `The connected model "${model}" (${provider}) cannot read images, so the picture would be ignored. Choose a vision-capable model on /ai-connect (for example Gemini, Claude or GPT-4o) or describe the part in text.`,
        },
        notices,
      };
    }
    if (s === 'model-dependent') {
      notices.push({ severity: 'warning', code: 'vision-unknown', path: '', message: `Whether "${model}" (${provider}) can read images depends on the model chosen by the provider; if the result ignores the picture, pick a vision model on /ai-connect.` });
    }
  }

  if (pdfs.length > 0 && pdfMode(provider) === 'text-only') {
    const empty = pdfs.filter((p) => !p.extractedText || !p.extractedText.trim());
    if (empty.length === pdfs.length && images.length === 0 && !prompt.trim()) {
      return {
        blocking: {
          code: 'pdf-unreadable',
          message: `${provider} receives PDFs only as text extracted in the browser, and no text could be extracted from ${pdfs.map((p) => p.name).join(', ')} (scanned or vector-only drawing). Export the drawing as PNG/JPG, use Gemini or Claude, or type the dimensions.`,
        },
        notices,
      };
    }
    notices.push({ severity: 'warning', code: 'pdf-text-only', path: '', message: `${provider} receives the PDF only as extracted text tokens; the model does not see the drawing's geometry. For drawings, upload a PNG/JPG or use Gemini or Claude.` });
    if (empty.length > 0) {
      notices.push({ severity: 'warning', code: 'pdf-no-text', path: '', message: `No text could be extracted from ${empty.map((p) => p.name).join(', ')}; the model only received the file name.` });
    }
  }
  return { notices };
}
