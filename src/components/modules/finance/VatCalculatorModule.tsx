'use client';

import React, { useState, useMemo } from 'react';
import { motion } from 'framer-motion';
import {
    Calculator, Receipt, PieChart,
    ArrowRightLeft, Plus, DollarSign, Percent
} from 'lucide-react';
import { useI18nStore } from '@/store/i18nStore';
import { useGlobalPrecision, formatEngineeringValue } from '@/components/calculator-kit/precisionUtils';

export default function VatCalculatorModule() {
  const precision = useGlobalPrecision();
    const { t } = useI18nStore();

    const [inputs, setInputs] = useState({
        amount: 1000,
        rate: 20,
        mode: 'exclude' as 'include' | 'exclude'
    });
    const results = useMemo(() => {
        const amt = inputs.amount;
        const rate = inputs.rate / 100;

        let net = 0;
        let vat = 0;
        let total = 0;

        if (inputs.mode === 'exclude') {
            net = amt;
            vat = amt * rate;
            total = amt + vat;
        } else {
            total = amt;
            net = amt / (1 + rate);
            vat = amt - net;
        }

        return { net, vat, total };
    }, [inputs]);

    return (
        <div className="flex flex-col h-full bg-[var(--bg-0)] text-gray-200 p-8 overflow-y-auto custom-scrollbar">
            {/* Header */}
            <div className="flex items-center justify-between mb-10">
                <div className="flex items-center gap-5">
                    <div className="p-4 bg-emerald-500/20 rounded-xl border border-emerald-500/30 text-emerald-400 shadow-lg ">
                        <Receipt size={28} />
                    </div>
                    <div>
                        <h2 className="text-3xl font-black text-white tracking-tighter">{t.modules?.vatCalculator?.title || 'Tax Calculator'}</h2>
                        <p className="text-[10px] text-gray-500 font-bold uppercase tracking-[0.3em]">Institutional Finance • OS Global Core</p>
                    </div>
                </div>

                <div className="flex bg-white/5 p-1 rounded-2xl border border-white/10 shadow-inner">
                    <button
                        onClick={() => setInputs({ ...inputs, mode: 'exclude' })}
                        className={`px-6 py-2 rounded-xl text-[10px] font-black uppercase tracking-widest transition-all ${inputs.mode === 'exclude' ? 'bg-[var(--cyan)] text-[var(--accent-ink)] shadow-xl' : 'text-gray-500 hover:text-gray-300'}`}
                    >
                        VAT Excluded
                    </button>
                    <button
                        onClick={() => setInputs({ ...inputs, mode: 'include' })}
                        className={`px-6 py-2 rounded-xl text-[10px] font-black uppercase tracking-widest transition-all ${inputs.mode === 'include' ? 'bg-[var(--cyan)] text-[var(--accent-ink)] shadow-xl' : 'text-gray-500 hover:text-gray-300'}`}
                    >
                        VAT Included
                    </button>
                </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-10">
                {/* Inputs & Controls */}
                <div className="lg:col-span-4 space-y-8">
                    <div className="bg-white/[0.03] border border-white/5 p-8 rounded-xl space-y-8">
                        <div className="space-y-4">
                            <label className="text-[10px] font-black text-gray-500 uppercase tracking-widest flex items-center gap-2">
                                <DollarSign size={12} className="text-emerald-400" /> Transaction Amount
                            </label>
                            <div className="relative">
                                <input
                                    type="number"
                                    value={inputs.amount}
                                    onChange={(e) => setInputs({ ...inputs, amount: Number(e.target.value) })}
                                    className={`w-full bg-black/40 border rounded-2xl px-6 py-4 text-2xl font-black font-mono focus:outline-none transition-colors text-white border-white/10 focus:border-emerald-500/50`}
                                />
                                <div className="absolute right-6 top-1/2 -translate-y-1/2 text-gray-600 font-black">CUR</div>
                            </div>
                        </div>

                        <div className="space-y-4">
                            <label className="text-[10px] font-black text-gray-500 uppercase tracking-widest flex items-center gap-2">
                                <Percent size={12} className="text-emerald-400" /> Tax Rate
                            </label>
                            <div className="grid grid-cols-4 gap-2">
                                {[1, 8, 18, 20].map(r => (
                                    <button
                                        key={r}
                                        onClick={() => setInputs({ ...inputs, rate: r })}
                                        className={`py-3 rounded-xl text-[10px] font-black border transition-all ${inputs.rate === r ? 'bg-emerald-500/20 border-emerald-500 text-emerald-400' : 'bg-black/20 border-white/5 text-gray-500 hover:border-white/20'}`}
                                    >
                                        {r}%
                                    </button>
                                ))}
                            </div>
                            <input
                                type="range" min="0" max="100" step="1"
                                value={inputs.rate}
                                onChange={(e) => setInputs({ ...inputs, rate: Number(e.target.value) })}
                                className="w-full h-1 bg-white/5 rounded-full appearance-none cursor-ew-resize accent-[var(--cyan)]"
                            />
                        </div>
                    </div>
                </div>

                {/* Main Results Display */}
                <div className="lg:col-span-8 flex flex-col gap-8">
                    <div className="border border-emerald-500/20 p-10 rounded-xl relative overflow-hidden flex flex-col justify-between h-full min-h-[400px]">
                        <div className="absolute top-0 right-0 p-10 opacity-10">
                            <PieChart size={240} strokeWidth={1}  />
                        </div>

                        <div className="relative z-10">
                            <div className={`text-[10px] font-black uppercase tracking-[0.4em] mb-8 flex items-center gap-2 text-emerald-500`}>
                                <div className="w-2 h-2 rounded-full bg-emerald-500" />
                                Comprehensive Breakdown
                            </div>

                            <div className="grid grid-cols-1 md:grid-cols-2 gap-12">
                                <div>
                                    <h4 className="text-[10px] font-black text-gray-500 uppercase tracking-widest mb-2">Net Amount</h4>
                                    <div className={`text-5xl font-black tracking-tighter text-white`}>
                                        {results.net.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                    </div>
                                </div>
                                <div>
                                    <h4 className="text-[10px] font-black text-gray-500 uppercase tracking-widest mb-2">
                                        VAT Amount ({inputs.rate}%)
                                    </h4>
                                    <div className={`text-5xl font-black tracking-tighter text-emerald-400`}>
                                        {results.vat.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                    </div>
                                </div>
                            </div>
                        </div>

                        <div className={`relative z-10 mt-12 pt-12 border-t flex items-end justify-between border-white/5`}>
                            <div>
                                <h4 className="text-[10px] font-black text-gray-500 uppercase tracking-widest mb-2">Total Gross</h4>
                                <div className={`text-5xl font-black tracking-tighter text-white`}>
                                    {results.total.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                </div>
                            </div>

                        </div>
                    </div>
                </div>
            </div>
        </div>
    );
}
