"use client";

import { useEffect } from "react";

/** True for a failed JS/CSS chunk download (webpack ChunkLoadError). */
export function isChunkLoadError(e: unknown): boolean {
    const s = e instanceof Error ? `${e.name}: ${e.message}` : String(e ?? "");
    return s.includes("ChunkLoadError") || s.includes("Loading chunk") || s.includes("Loading CSS chunk");
}

/**
 * One reload per 30 s at most (shared stamp with the inline CHUNK_RECOVERY_SCRIPT), so a failing page cannot loop.
 * Returns false when a reload already happened in the last 30 s (the page keeps failing).
 */
export function reloadOnce(): boolean {
    try {
        const k = "alucalc-chunk-reload";
        if (Date.now() - (Number(sessionStorage.getItem(k)) || 0) < 30000) return false;
        sessionStorage.setItem(k, String(Date.now()));
    } catch {
        return false;
    }
    window.location.reload();
    return true;
}

export function useChunkErrorFix() {
    useEffect(() => {
        if (process.env.NODE_ENV === "development") {
            return;
        }

        const originalError = console.error;
        console.error = (...args) => {
            if (
                typeof args[0] === "string" &&
                (args[0].includes("Loading chunk") || args[0].includes("ChunkLoadError"))
            ) {
                reloadOnce();
            }
            originalError.apply(console, args);
        };

        const handler = (event: ErrorEvent) => {
            if (
                event.message &&
                (event.message.includes("Loading chunk") ||
                    event.message.includes("ChunkLoadError"))
            ) {
                reloadOnce();
            }
        };

        window.addEventListener("error", handler);
        return () => {
            console.error = originalError;
            window.removeEventListener("error", handler);
        };
    }, []);
}
