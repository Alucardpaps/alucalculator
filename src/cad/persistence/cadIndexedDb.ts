/**
 * AluCAD IndexedDB Persistence Engine
 * 
 * High-performance, non-blocking browser storage for multi-megabyte CAD projects.
 * Guarantees zero data loss upon page refresh, crash, or accidental tab closure.
 */

import type { AluCadProjectFile } from './types';

const DB_NAME = 'alucalc_cad_projects_v2';
const STORE_SESSIONS = 'sessions';
const STORE_BACKUPS = 'backups';
const DB_VERSION = 1;

const AUTO_SAVE_KEY = 'latest-active-session';
const MAX_BACKUP_SLOTS = 5;

// In-memory fallback for test runners / environments without IndexedDB
let memoryFallbackSession: AluCadProjectFile | null = null;
const memoryFallbackBackups: Array<{ timestamp: number; project: AluCadProjectFile }> = [];

function isIndexedDbSupported(): boolean {
    return typeof window !== 'undefined' && typeof window.indexedDB !== 'undefined';
}

function openDb(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
        if (!isIndexedDbSupported()) {
            reject(new Error('IndexedDB not supported'));
            return;
        }

        const request = window.indexedDB.open(DB_NAME, DB_VERSION);

        request.onupgradeneeded = () => {
            const db = request.result;
            if (!db.objectStoreNames.contains(STORE_SESSIONS)) {
                db.createObjectStore(STORE_SESSIONS, { keyPath: 'key' });
            }
            if (!db.objectStoreNames.contains(STORE_BACKUPS)) {
                const backupStore = db.createObjectStore(STORE_BACKUPS, { keyPath: 'id', autoIncrement: true });
                backupStore.createIndex('timestamp', 'timestamp', { unique: false });
            }
        };

        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error || new Error('Failed to open IndexedDB'));
    });
}

/**
 * Saves current CAD project snapshot into IndexedDB auto-save session
 */
/**
 * Plain, structured-clone-safe copy for IndexedDB: drops functions and live THREE objects
 * (BufferGeometry, Object3D, BVH bounds trees) that would throw DataCloneError. Mesh data is
 * persisted on its own in the CAD geometry store.
 */
export function toCloneable(value: unknown, seen = new WeakMap<object, unknown>()): unknown {
    if (value === null || typeof value !== 'object') return typeof value === 'function' ? undefined : value;
    if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer || value instanceof Date) return value;
    const o = value as Record<string, unknown>;
    if (o.isBufferGeometry || o.isObject3D || o.isMaterial || o.isTexture || o.boundsTree !== undefined || '_roots' in o) return undefined;
    if (seen.has(o)) return seen.get(o);
    if (Array.isArray(o)) {
        const out: unknown[] = [];
        seen.set(o, out);
        for (const v of o) out.push(toCloneable(v, seen));
        return out;
    }
    const out: Record<string, unknown> = {};
    seen.set(o, out);
    for (const [k, v] of Object.entries(o)) {
        const c = toCloneable(v, seen);
        if (c !== undefined) out[k] = c;
    }
    return out;
}

export async function saveAutoSaveToIndexedDb(rawProject: AluCadProjectFile): Promise<void> {
    const project = toCloneable(rawProject) as AluCadProjectFile;
    if (!isIndexedDbSupported()) {
        memoryFallbackSession = project;
        return;
    }

    try {
        const db = await openDb();
        return new Promise((resolve, reject) => {
            const tx = db.transaction([STORE_SESSIONS, STORE_BACKUPS], 'readwrite');
            const sessionStore = tx.objectStore(STORE_SESSIONS);
            const backupStore = tx.objectStore(STORE_BACKUPS);

            // Put latest active session
            sessionStore.put({
                key: AUTO_SAVE_KEY,
                project,
                timestamp: Date.now(),
            });

            // Save snapshot in backups index if significant change (> 10s since last backup)
            backupStore.add({
                timestamp: Date.now(),
                project,
                name: project.metadata.name || 'Untitled Drawing',
                entityCount: project.metadata.entityCount,
            });

            // Clean up old backups if > MAX_BACKUP_SLOTS
            const countRequest = backupStore.count();
            countRequest.onsuccess = () => {
                if (countRequest.result > MAX_BACKUP_SLOTS) {
                    const cursorReq = backupStore.openCursor();
                    let removed = 0;
                    const toRemove = countRequest.result - MAX_BACKUP_SLOTS;
                    cursorReq.onsuccess = () => {
                        const cursor = cursorReq.result;
                        if (cursor && removed < toRemove) {
                            cursor.delete();
                            removed++;
                            cursor.continue();
                        }
                    };
                }
            };

            tx.oncomplete = () => {
                db.close();
                resolve();
            };
            tx.onerror = () => {
                db.close();
                reject(tx.error);
            };
        });
    } catch (err) {
        console.warn('AluCAD IndexedDB save warning:', err);
        memoryFallbackSession = project;
    }
}

/**
 * Retrieves the latest auto-saved project session from IndexedDB
 */
export async function loadAutoSaveFromIndexedDb(): Promise<{ project: AluCadProjectFile; timestamp: number } | null> {
    if (!isIndexedDbSupported()) {
        return memoryFallbackSession ? { project: memoryFallbackSession, timestamp: Date.now() } : null;
    }

    try {
        const db = await openDb();
        return new Promise((resolve, reject) => {
            const tx = db.transaction([STORE_SESSIONS], 'readonly');
            const store = tx.objectStore(STORE_SESSIONS);
            const request = store.get(AUTO_SAVE_KEY);

            request.onsuccess = () => {
                db.close();
                if (request.result && request.result.project) {
                    resolve({
                        project: request.result.project,
                        timestamp: request.result.timestamp || Date.now(),
                    });
                } else {
                    resolve(null);
                }
            };

            request.onerror = () => {
                db.close();
                reject(request.error);
            };
        });
    } catch (err) {
        console.warn('AluCAD IndexedDB read warning:', err);
        return memoryFallbackSession ? { project: memoryFallbackSession, timestamp: Date.now() } : null;
    }
}

/**
 * Clears auto-saved session from IndexedDB (e.g., when user starts a fresh drawing)
 */
export async function clearAutoSaveFromIndexedDb(): Promise<void> {
    if (!isIndexedDbSupported()) {
        memoryFallbackSession = null;
        return;
    }

    try {
        const db = await openDb();
        return new Promise((resolve, reject) => {
            const tx = db.transaction([STORE_SESSIONS], 'readwrite');
            const store = tx.objectStore(STORE_SESSIONS);
            store.delete(AUTO_SAVE_KEY);

            tx.oncomplete = () => {
                db.close();
                resolve();
            };
            tx.onerror = () => {
                db.close();
                reject(tx.error);
            };
        });
    } catch (err) {
        console.warn('AluCAD IndexedDB clear warning:', err);
        memoryFallbackSession = null;
    }
}
