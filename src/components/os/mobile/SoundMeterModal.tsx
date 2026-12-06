'use client';

import React, { useState, useEffect, useRef } from 'react';
import { X, Volume2, Play, Square, Settings, RefreshCw } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import type { FieldToolsStrings } from '@/locales/fieldToolsTranslations';
import { getFieldToolsStrings } from '@/locales/fieldToolsTranslations';
import { useI18nStore } from '@/store/i18nStore';
import { t12 } from '@/locales/t12';
import { playClickSound, playWarningSound, playSuccessSound } from '@/mobile/services/audioSynth';

interface SoundMeterModalProps {
    isOpen: boolean;
    onClose: () => void;
    ft?: FieldToolsStrings;
    debugMode?: boolean;
}

function evaluateNoiseSeverity(db: number, ft?: FieldToolsStrings) {
    if (db < 80) {
        return {
            zone: 'SAFE',
            label: ft?.safetyZoneSafe || 'Safe (<80 dB)',
            desc: ft?.noiseLevelQuiet || 'Safe environment. No hearing damage risk.',
            color: 'text-emerald-400 border-emerald-500/20 bg-emerald-500/5 bg-emerald-950/20'
        };
    } else if (db < 85) {
        return {
            zone: 'MODERATE',
            label: ft?.safetyZoneModerate || 'Moderate (80-85 dB)',
            desc: ft?.noiseLevelModerate || 'Safe for short terms. Watch out for prolonged exposure.',
            color: 'text-yellow-400 border-yellow-500/20 bg-yellow-500/5 bg-yellow-950/20'
        };
    } else if (db < 90) {
        return {
            zone: 'ACTION',
            label: ft?.safetyZoneActionNeeded || 'Action Level (85-90 dB)',
            desc: ft?.noiseLevelActionNeeded || 'OSHA Action Level. Hearing protection recommended for 8+ hour shifts.',
            color: 'text-orange-400 border-orange-500/20 bg-orange-500/5 bg-orange-950/20'
        };
    } else if (db < 100) {
        return {
            zone: 'DANGER',
            label: ft?.safetyZoneDangerous || 'Dangerous (90-100 dB)',
            desc: ft?.noiseLevelDangerous || 'Dangerous. OSHA Limit. Hearing protection mandatory for exposure.',
            color: 'text-red-400 border-red-500/20 bg-red-500/5 bg-red-950/20'
        };
    } else {
        return {
            zone: 'CRITICAL',
            label: ft?.safetyZoneExtreme || 'Extreme (>100 dB)',
            desc: ft?.noiseLevelExtreme || 'Extreme hazard. High risk of immediate hearing loss. Avoid entry.',
            color: 'text-rose-500 border-rose-500/30 bg-rose-500/5 bg-rose-950/30'
        };
    }
}

export function SoundMeterModal({ isOpen, onClose, ft: propFt, debugMode = false }: SoundMeterModalProps) {
    const { language } = useI18nStore();
    const ft = propFt || getFieldToolsStrings(language);
    const [isMeasuring, setIsMeasuring] = useState(false);
    const [currentDb, setCurrentDb] = useState(30);
    const [peakDb, setPeakDb] = useState(30);
    const [isSimulated, setIsSimulated] = useState(false);
    const [micError, setMicError] = useState(false);
    const [hasReading, setHasReading] = useState(false);
    const [simSource, setSimSource] = useState<'office' | 'traffic' | 'factory' | 'pneumatic' | 'jet'>('office');
    const [micPermission, setMicPermission] = useState<'default' | 'granted' | 'denied'>('default');

    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const animationRef = useRef<number | null>(null);
    const audioCtxRef = useRef<AudioContext | null>(null);
    const analyserRef = useRef<AnalyserNode | null>(null);
    const streamRef = useRef<MediaStream | null>(null);
    const dbHistoryRef = useRef<number[]>([]);
    const maxHistoryPoints = 120;

    useEffect(() => {
        // Clear logic on close
        if (!isOpen) {
            stopMeasurement();
        }
        return () => stopMeasurement();
    }, [isOpen]);

    const requestPermissionAndStart = async () => {
        playClickSound();
        try {
            const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
            streamRef.current = stream;
            setMicPermission('granted');
            setMicError(false);
            setIsSimulated(false);
            startAudioAnalysis(stream);
        } catch (err) {
            console.warn('[SoundMeter] Microphone unavailable or permission denied:', err);
            setMicPermission('denied');
            setMicError(true);
            setIsMeasuring(false);
        }
    };

    const startAudioAnalysis = (stream: MediaStream) => {
        setIsMeasuring(true);
        setHasReading(true);
        dbHistoryRef.current = [];
        
        try {
            const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
            const ctx = new AudioContextClass();
            audioCtxRef.current = ctx;

            const source = ctx.createMediaStreamSource(stream);
            const analyser = ctx.createAnalyser();
            analyser.fftSize = 256;
            analyserRef.current = analyser;
            source.connect(analyser);

            const bufferLength = analyser.fftSize;
            const dataArray = new Uint8Array(bufferLength);
            const freqData = new Uint8Array(analyser.frequencyBinCount);

            const drawLoop = () => {
                if (!analyserRef.current) return;
                
                // Get time-domain data for decibel calculation
                analyser.getByteTimeDomainData(dataArray);
                
                // Calculate RMS (Root Mean Square)
                let sum = 0;
                for (let i = 0; i < bufferLength; i++) {
                    const val = (dataArray[i] - 128) / 128;
                    sum += val * val;
                }
                const rms = Math.sqrt(sum / bufferLength);
                
                // Map RMS to decibels (approximated based on mic reference levels)
                let db = rms > 0.0001 ? 20 * Math.log10(rms) + 110 : 30;
                db = Math.max(30, Math.min(125, db));
                
                setCurrentDb(db);
                setPeakDb(p => {
                    if (db > p) {
                        if (db > 85 && p <= 85) playWarningSound();
                        return db;
                    }
                    return p;
                });

                // Add to history
                dbHistoryRef.current.push(db);
                if (dbHistoryRef.current.length > maxHistoryPoints) {
                    dbHistoryRef.current.shift();
                }

                // Get Frequency Data for rendering spectrum
                analyser.getByteFrequencyData(freqData);
                drawSpectrum(freqData);

                animationRef.current = requestAnimationFrame(drawLoop);
            };

            animationRef.current = requestAnimationFrame(drawLoop);

        } catch (e) {
            console.error('[SoundMeter] Failed to build Web Audio nodes:', e);
            setMicError(true);
            setIsMeasuring(false);
        }
    };

    const startSimulatedAnalysis = () => {
        setIsMeasuring(true);
        setHasReading(true);
        dbHistoryRef.current = [];

        const simLoop = () => {
            let baseDb = 40;
            let variation = 3;
            if (simSource === 'traffic') { baseDb = 75; variation = 5; }
            else if (simSource === 'factory') { baseDb = 88; variation = 4; }
            else if (simSource === 'pneumatic') { baseDb = 100; variation = 6; }
            else if (simSource === 'jet') { baseDb = 115; variation = 3; }

            const db = baseDb + (Math.random() - 0.5) * variation;
            setCurrentDb(db);
            setPeakDb(p => {
                const nextPeak = Math.max(p, db);
                if (nextPeak > 85 && p <= 85) playWarningSound();
                return nextPeak;
            });

            dbHistoryRef.current.push(db);
            if (dbHistoryRef.current.length > maxHistoryPoints) {
                dbHistoryRef.current.shift();
            }

            // Create fake FFT frequency coefficients
            const freqData = new Uint8Array(128);
            const time = Date.now() / 1000;
            for (let i = 0; i < 128; i++) {
                // Generate a spectrum with peaks corresponding to simulated gear/motor whines or exhaust hums
                let factor = 0;
                if (simSource === 'office') {
                    factor = 20 * Math.sin(i / 10) + 15 * Math.sin(i / 3) + 30;
                } else if (simSource === 'traffic') {
                    factor = 50 * Math.sin(i / 20) + 40 * Math.sin(i / 5) + 60;
                } else if (simSource === 'factory') {
                    factor = 80 * Math.sin(i / 15 + time) + 30 * Math.cos(i / 2) + 90;
                } else if (simSource === 'pneumatic') {
                    factor = 100 * Math.sin(i / 8) + 60 * Math.cos(i / 1.5 + time * 5) + 120;
                } else {
                    factor = 120 * Math.sin(i / 40) + 50 * Math.sin(i / 4 + time * 10) + 140;
                }
                freqData[i] = Math.max(10, Math.min(255, factor + (Math.random() - 0.5) * 20));
            }
            drawSpectrum(freqData);

            animationRef.current = requestAnimationFrame(simLoop);
        };

        animationRef.current = requestAnimationFrame(simLoop);
    };

    const drawSpectrum = (freqData: Uint8Array) => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        const width = canvas.width;
        const height = canvas.height;
        ctx.clearRect(0, 0, width, height);

        // Draw grid
        ctx.strokeStyle = 'rgba(0, 229, 255, 0.04)';
        ctx.lineWidth = 1;
        for (let i = 0; i < width; i += 40) {
            ctx.beginPath();
            ctx.moveTo(i, 0);
            ctx.lineTo(i, height);
            ctx.stroke();
        }
        for (let j = 0; j < height; j += 25) {
            ctx.beginPath();
            ctx.moveTo(0, j);
            ctx.lineTo(width, j);
            ctx.stroke();
        }

        // Draw frequency bars
        const barWidth = (width / freqData.length) * 1.5;
        let barHeight;
        let x = 0;

        for (let i = 0; i < freqData.length; i++) {
            barHeight = (freqData[i] / 255) * height * 0.85;

            // Heatmap color: Cyan -> Yellow -> Magenta based on intensity
            const intensity = freqData[i] / 255;
            let barColor = 'rgba(6, 182, 212, 0.7)'; // Cyan
            if (intensity > 0.8) {
                barColor = 'rgba(236, 72, 153, 0.8)'; // Pink/Magenta
            } else if (intensity > 0.5) {
                barColor = 'rgba(234, 179, 8, 0.75)'; // Yellow
            }

            ctx.fillStyle = barColor;
            ctx.fillRect(x, height - barHeight, barWidth - 1, barHeight);

            x += barWidth;
        }

        // Draw rolling history line on top
        if (dbHistoryRef.current.length > 1) {
            ctx.strokeStyle = 'rgba(0, 229, 255, 0.3)';
            ctx.lineWidth = 2;
            ctx.beginPath();
            dbHistoryRef.current.forEach((dbVal, idx) => {
                const xCoord = (idx / maxHistoryPoints) * width;
                const yCoord = height - ((dbVal - 30) / 90) * height * 0.7 - 10;
                if (idx === 0) ctx.moveTo(xCoord, yCoord);
                else ctx.lineTo(xCoord, yCoord);
            });
            ctx.stroke();
        }
    };

    const stopMeasurement = () => {
        setIsMeasuring(false);
        if (animationRef.current) {
            cancelAnimationFrame(animationRef.current);
            animationRef.current = null;
        }
        if (streamRef.current) {
            streamRef.current.getTracks().forEach(track => track.stop());
            streamRef.current = null;
        }
        if (audioCtxRef.current) {
            audioCtxRef.current.close();
            audioCtxRef.current = null;
        }
        analyserRef.current = null;
    };

    const handleResetPeak = () => {
        playClickSound();
        setPeakDb(currentDb);
    };

    // No microphone reading: show no dB value and a neutral severity card (never the 30 dB floor as a result).
    const noReading = !hasReading || (micError && !isSimulated);
    const severity = noReading
        ? { zone: 'NONE', label: '—', desc: '', color: 'text-[var(--muted)] border-[var(--line)] bg-[var(--bg-2)]' }
        : evaluateNoiseSeverity(currentDb, ft);

    return (
        <AnimatePresence>
            {isOpen && (
                <motion.div 
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    className="fixed inset-0 z-50 bg-[var(--bg-0)]/90 flex flex-col justify-end md:justify-center p-0 md:p-6"
                >
                    <div className="w-full max-w-lg mx-auto bg-[var(--bg-0)] border-t md:border border-cyan-900/30 rounded-t-xl md:rounded-3xl shadow-2xl overflow-hidden flex flex-col h-[90vh] md:h-auto max-h-[85vh]">
                        {/* Header */}
                        <header className="flex-none p-5 border-b border-white/5 flex items-center justify-between bg-black/20">
                            <div>
                                <h3 className="font-bold text-sm text-white uppercase tracking-wider flex items-center gap-2">
                                    <Volume2 size={16} className="text-cyan-400 animate-pulse" />
                                    {ft.soundMeter || 'Sound Decibel Meter'}
                                </h3>
                                <p className="text-[10px] text-slate-500 font-mono mt-0.5">{ft.soundMeterDesc || 'Real-time ambient noise analyzer'}</p>
                            </div>
                            <button 
                                onClick={() => { playClickSound(); onClose(); }}
                                className="p-2 rounded-xl bg-white/5 text-slate-400 hover:text-white active:scale-95 transition-all cursor-pointer"
                            >
                                <X size={16} />
                            </button>
                        </header>

                        {/* Visualizer Canvas */}
                        <div className="flex-none p-4 bg-black flex flex-col items-center justify-center relative">
                            <canvas 
                                ref={canvasRef}
                                width={480}
                                height={160}
                                className="w-full h-[140px] bg-slate-950/60 rounded-2xl border border-white/5 shadow-inner"
                            />
                            
                            <div className="absolute top-6 left-6 text-[9px] font-mono text-cyan-400/50 uppercase select-none">
                                FFT Frequency Spectrum (125Hz - 8kHz)
                            </div>

                            <div className="absolute top-6 right-6 select-none">
                                {isMeasuring ? (
                                    <span className="flex items-center gap-1 text-[9px] font-mono font-bold text-cyan-400 bg-cyan-500/10 border border-cyan-500/20 px-2 py-0.5 rounded-full animate-pulse">
                                        LIVE FFT
                                    </span>
                                ) : (
                                    <span className="text-[9px] font-mono font-bold text-slate-500 bg-slate-900 border border-white/5 px-2 py-0.5 rounded-full">
                                        STANDBY
                                    </span>
                                )}
                            </div>
                        </div>

                        {/* Telemetry numbers & compliance */}
                        <div className="flex-1 overflow-y-auto p-5 space-y-4 custom-scrollbar">
                            
                            {/* Big decibel dials */}
                            <div className="grid grid-cols-2 gap-4">
                                <div className="p-4 bg-slate-950/30 border border-white/5 rounded-2xl text-center space-y-1 relative group overflow-hidden">
                                    <div className="absolute inset-0 opacity-0 group-hover:opacity-100 transition-opacity" />
                                    <span className="text-[9px] font-mono text-slate-500 uppercase tracking-wider block">{ft.soundIntensityDb || 'Sound Intensity'}</span>
                                    <span className={`text-3xl font-black font-mono tracking-tighter ${currentDb > 85 ? 'text-red-400 animate-pulse' : 'text-cyan-400'}`}>
                                        {noReading ? '—' : currentDb.toFixed(1)} <span className="text-xs font-normal text-slate-400 font-sans">dB</span>
                                    </span>
                                </div>

                                <div className="p-4 bg-slate-950/30 border border-white/5 rounded-2xl text-center space-y-1 relative overflow-hidden">
                                    <span className="text-[9px] font-mono text-slate-500 uppercase tracking-wider block">{ft.peakDb || 'Peak level'}</span>
                                    <div className="flex items-baseline justify-center gap-1.5">
                                        <span className="text-3xl font-black font-mono text-slate-300 tracking-tighter">
                                            {noReading ? '—' : peakDb.toFixed(1)} <span className="text-xs font-normal text-slate-400 font-sans">dB</span>
                                        </span>
                                        <button 
                                            onClick={handleResetPeak}
                                            className="p-1 rounded bg-white/5 text-slate-500 hover:text-white transition-all cursor-pointer"
                                            title="Reset Peak"
                                        >
                                            <RefreshCw size={10} />
                                        </button>
                                    </div>
                                </div>
                            </div>

                            {/* OSHA safety classification card */}
                            <div className={`p-4 rounded-2xl border transition-all duration-300 flex items-center justify-between ${severity.color}`}>
                                <div className="space-y-1">
                                    <span className="text-[9px] font-mono font-bold block uppercase tracking-wider">{ft.noiseSeverityOSHA || 'OSHA Noise Compliance'}</span>
                                    <h4 className="font-extrabold text-sm text-white leading-tight">
                                        {severity.label}
                                    </h4>
                                    <p className="text-[9px] text-slate-400 leading-snug">
                                        {severity.desc}
                                    </p>
                                </div>
                                <div className="p-2.5 rounded-xl bg-black/40 border border-white/5 text-center font-mono font-bold text-[9px] shrink-0 text-cyan-400 select-none">
                                    OSHA H.1
                                </div>
                            </div>

                            {micError && !isSimulated && (
                                <div role="alert" className="p-3 border border-[var(--bad)] text-[var(--bad)] rounded-xl text-[11px]">
                                    {t12(language, 'Microphone unavailable or permission denied. No measurement is shown.', 'Mikrofon kullanılamıyor veya izin reddedildi. Ölçüm gösterilmiyor.')}
                                </div>
                            )}
                            {isSimulated && (
                                <div role="status" className="p-3 border border-[var(--warn)] text-[var(--warn)] rounded-xl text-[11px] font-bold">
                                    {t12(language, 'Simulation — not a measurement. Values below are generated, not measured by a microphone.', 'Simülasyon — ölçüm değildir. Aşağıdaki değerler mikrofonla ölçülmedi, üretilmiştir.')}
                                </div>
                            )}

                            {/* Simulator Sandbox (explicit user action only) */}
                            {(isSimulated || debugMode) && (
                                <div className="p-4 bg-slate-950/60 border border-yellow-500/10 rounded-2xl space-y-3">
                                    <div className="flex items-center justify-between pb-1 border-b border-white/5">
                                        <span className="text-[9px] font-mono font-bold text-yellow-500 uppercase tracking-wider flex items-center gap-1">
                                            <Settings size={10} />
                                            {ft.noiseSimulator || 'Noise Simulator (Sandbox)'}
                                        </span>
                                        {isSimulated ? (
                                            <span className="text-[9px] font-mono text-[var(--warn)]">{t12(language, 'Simulation — not a measurement', 'Simülasyon — ölçüm değildir')}</span>
                                        ) : (
                                            <button
                                                onClick={() => { stopMeasurement(); setMicError(false); setIsSimulated(true); startSimulatedAnalysis(); }}
                                                className="px-2 py-1 border border-[var(--line)] rounded text-[10px] cursor-pointer"
                                            >
                                                {t12(language, 'Start simulator (not a measurement)', 'Simülatörü başlat (ölçüm değil)')}
                                            </button>
                                        )}
                                    </div>
                                    <div className="space-y-1 text-[10px] font-mono">
                                        <label className="text-slate-500 block text-[9px] uppercase tracking-wider">{ft.noiseSource || 'Select Noise Source'}</label>
                                        <select 
                                            value={simSource} 
                                            onChange={e => {
                                                playClickSound();
                                                setSimSource(e.target.value as any);
                                            }}
                                            className="w-full bg-[var(--bg-0)] border border-cyan-900/30 rounded-lg p-2.5 text-white text-xs outline-none focus:border-cyan-500 transition-all cursor-pointer"
                                        >
                                            <option value="office">{ft.sourceOffice || 'Quiet Office (40 dB)'}</option>
                                            <option value="traffic">{ft.sourceTraffic || 'Heavy Traffic (75 dB)'}</option>
                                            <option value="factory">{ft.sourceFactory || 'Factory Machinery (88 dB)'}</option>
                                            <option value="pneumatic">{ft.sourcePneumatic || 'Pneumatic Hammer (100 dB)'}</option>
                                            <option value="jet">{ft.sourceJet || 'Jet Engine (115 dB)'}</option>
                                        </select>
                                    </div>
                                </div>
                            )}

                        </div>

                        {/* Controls */}
                        <div className="flex-none p-5 bg-slate-950/40 border-t border-white/5 flex gap-3">
                            {micPermission === 'default' && !isSimulated && (
                                <button
                                    onClick={requestPermissionAndStart}
                                    className="flex-1 py-3.5 bg-yellow-500 text-black font-extrabold text-xs uppercase tracking-widest rounded-xl hover:bg-yellow-400 transition-all active:scale-95 cursor-pointer"
                                >
                                    {ft.enableMicrophone || 'Enable Microphone'}
                                </button>
                            )}

                            {micPermission !== 'default' || isSimulated ? (
                                isMeasuring ? (
                                    <button
                                        onClick={() => { playClickSound(); stopMeasurement(); }}
                                        className="flex-1 py-3.5 bg-red-600 hover:bg-red-500 text-white font-extrabold text-xs uppercase tracking-widest rounded-xl transition-all active:scale-95 flex items-center justify-center gap-1.5 cursor-pointer"
                                    >
                                        <Square size={14} className="fill-white" />
                                        {ft.stopAnalysis || 'Stop Analysis'}
                                    </button>
                                ) : (
                                    <button
                                        onClick={() => {
                                            playClickSound();
                                            if (isSimulated) startSimulatedAnalysis();
                                            else if (streamRef.current) startAudioAnalysis(streamRef.current);
                                            else requestPermissionAndStart();
                                        }}
                                        className="flex-1 py-3.5 bg-cyan-500 hover:bg-cyan-400 text-[var(--accent-ink)] font-extrabold text-xs uppercase tracking-widest rounded-xl transition-all active:scale-95 flex items-center justify-center gap-1.5 cursor-pointer"
                                    >
                                        <Play size={14} className="fill-black" />
                                        {ft.startAnalysis || 'Start Analysis'}
                                    </button>
                                )
                            ) : null}
                        </div>
                    </div>
                </motion.div>
            )}
        </AnimatePresence>
    );
}
