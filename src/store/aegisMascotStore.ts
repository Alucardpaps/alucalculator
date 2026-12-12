'use client';
/**
 * AeGiS Mini mascot state (docs/assets/aegis/PLAN.md §3.1): form, interaction mode, activity,
 * voice state and the calculator-helper context. Separate from the chat store (aegisStore.ts):
 * the mascot only shows and voices what the one AeGiS conversation says.
 */
import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export type LocomotionForm = 'quadruped' | 'bipedal';
export type InteractionMode = 'roam_3d' | 'voice_chat' | 'calc_helper' | 'hidden';
export type MascotActivity = 'idle' | 'walking' | 'thinking' | 'listening' | 'speaking' | 'success' | 'warning';
export type VoiceState = 'idle' | 'listening' | 'processing' | 'speaking';

export interface CalcContextData {
  calculatorId: string;
  calculatorName: string;
  /** formula of the governing result, as the engine traced it (LaTeX or plain) */
  formulaHint: string;
  /** standard / reference the calculator cites */
  standard?: string;
  safetyFactor?: number;
  /** label of the output the safety factor came from */
  safetyLabel?: string;
  status: 'safe' | 'warning' | 'critical' | 'neutral';
  summaryMessage: { tr: string; en: string };
  /** engine warnings, already in the page language */
  warnings: string[];
}

export interface AegisMascotState {
  form: LocomotionForm;
  interactionMode: InteractionMode;
  activity: MascotActivity;
  voiceState: VoiceState;
  isMuted: boolean;
  isRoamingEnabled: boolean;
  /** 'natural' = Supertonic 3 on-device neural voice (opt-in download), 'browser' = Web Speech voice */
  voiceEngine: 'browser' | 'natural';
  /** Supertonic 3 voice style (F1–F5, M1–M5) */
  voiceStyle: string;
  setVoiceEngine: (e: 'browser' | 'natural') => void;
  setVoiceStyle: (v: string) => void;
  bubbleText: string | null;
  calcContext: CalcContextData | null;

  setForm: (form: LocomotionForm) => void;
  setInteractionMode: (mode: InteractionMode) => void;
  setActivity: (activity: MascotActivity) => void;
  setVoiceState: (v: VoiceState) => void;
  setBubbleText: (t: string | null) => void;
  openCalcHelper: (context: CalcContextData) => void;
  closeCalcHelper: () => void;
  openVoiceBubble: (initialText?: string) => void;
  closeVoiceBubble: () => void;
  toggleMute: () => void;
  setRoaming: (on: boolean) => void;
  hideMascot: () => void;
}

const activityOf = (s: CalcContextData['status']): MascotActivity => (s === 'safe' ? 'success' : s === 'neutral' ? 'idle' : 'warning');

export const useAegisMascotStore = create<AegisMascotState>()(
  persist(
    (set) => ({
      form: 'quadruped',
      interactionMode: 'roam_3d',
      activity: 'idle',
      voiceState: 'idle',
      isMuted: false,
      isRoamingEnabled: true,
      voiceEngine: 'browser',
      // F2: bright, young and clear — matches the small wolf-fox companion (chosen over F1/F3–F5 and M1–M5)
      voiceStyle: 'F2',
      setVoiceEngine: (voiceEngine) => set({ voiceEngine }),
      setVoiceStyle: (voiceStyle) => set({ voiceStyle }),
      bubbleText: null,
      calcContext: null,

      setForm: (form) => set({ form }),
      setInteractionMode: (interactionMode) => set({ interactionMode }),
      setActivity: (activity) => set({ activity }),
      setVoiceState: (voiceState) => set({ voiceState }),
      setBubbleText: (bubbleText) => set({ bubbleText }),
      // stays on four legs in every mode (owner's choice; the concept's standing pose is not used)
      openCalcHelper: (calcContext) => set({ calcContext, interactionMode: 'calc_helper', activity: activityOf(calcContext.status) }),
      closeCalcHelper: () => set({ calcContext: null, interactionMode: 'roam_3d', activity: 'idle' }),
      openVoiceBubble: (initialText) => set({ interactionMode: 'voice_chat', bubbleText: initialText ?? null, activity: 'listening' }),
      closeVoiceBubble: () => set({ interactionMode: 'roam_3d', form: 'quadruped', bubbleText: null, activity: 'idle', voiceState: 'idle' }),
      toggleMute: () => set((s) => ({ isMuted: !s.isMuted })),
      setRoaming: (isRoamingEnabled) => set({ isRoamingEnabled, interactionMode: isRoamingEnabled ? 'roam_3d' : 'hidden' }),
      hideMascot: () => set({ interactionMode: 'hidden', isRoamingEnabled: false, calcContext: null, bubbleText: null }),
    }),
    {
      name: 'alucalc-aegis-mascot-v1',
      // only preferences survive a reload; live activity never does
      partialize: (s) => ({ isMuted: s.isMuted, isRoamingEnabled: s.isRoamingEnabled, voiceEngine: s.voiceEngine, voiceStyle: s.voiceStyle }),
    },
  ),
);
