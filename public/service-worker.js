/**
 * AluCalculator Pro - Service Worker
 * Enables offline-first functionality for factory floor usage
 */

const CACHE_VERSION = 'v6.0.0';
const STATIC_CACHE = `alucalc-static-${CACHE_VERSION}`;
const DATA_CACHE = `alucalc-data-${CACHE_VERSION}`;
const RUNTIME_CACHE = `alucalc-runtime-${CACHE_VERSION}`;

// Critical assets to cache immediately
const STATIC_ASSETS = [
    '/',
    '/offline.html',
    '/manifest.json'
];

// Assets to cache on first access
const CACHE_ON_DEMAND = [
    '/data/fasteners.json',
    '/data/materials.json'
];

/**
 * Install Event - Pre-cache static assets & Skip Waiting immediately
 */
self.addEventListener('install', (event) => {
    console.log('[SW] Installing Service Worker v6.0.0...');

    event.waitUntil(
        caches.open(STATIC_CACHE)
            .then((cache) => {
                console.log('[SW] Pre-caching static assets');
                return cache.addAll(STATIC_ASSETS).catch(err => {
                    console.warn('[SW] Non-fatal precache error:', err);
                });
            })
            .then(() => self.skipWaiting())
    );
});

/**
 * Activate Event - Clean up all old caches & claim clients immediately
 */
self.addEventListener('activate', (event) => {
    console.log('[SW] Activating Service Worker v6.0.0...');

    event.waitUntil(
        caches.keys()
            .then((cacheNames) => {
                return Promise.all(
                    cacheNames
                        .filter((name) => {
                            return !name.includes(CACHE_VERSION);
                        })
                        .map((name) => {
                            console.log('[SW] Deleting old cache:', name);
                            return caches.delete(name);
                        })
                );
            })
            .then(() => self.clients.claim())
    );
});

// Explicit message handler for immediate updates
self.addEventListener('message', (event) => {
    if (event.data && event.data.type === 'SKIP_WAITING') {
        self.skipWaiting();
    }
});

/**
 * Fetch Event - Network-first for API, Cache-first for static
 */
self.addEventListener('fetch', (event) => {
    let { request } = event;
    let url = new URL(request.url);

    // Skip non-GET requests
    if (request.method !== 'GET') return;

    // Skip external requests
    if (url.origin !== location.origin) return;

    // Rewrite Next.js client dynamic route RSC payload fetch calls.
    // Next.js static export generates nested directory payloads like:
    // .../__next.calculators/$d$slug/
    // but the client-side router requests dot-separated files like:
    // .../__next.calculators.$d$slug.txt or .../__next.calculators.$d$slug.__PAGE__.txt
    // We rewrite the dot separator back to a slash.
    if (url.pathname.includes('__next.')) {
        let rewrittenPathname = url.pathname;
        const prefix = '__next.';
        const nextIdx = rewrittenPathname.indexOf(prefix);
        
        if (nextIdx !== -1) {
            const before = rewrittenPathname.substring(0, nextIdx);
            const afterPrefix = rewrittenPathname.substring(nextIdx + prefix.length);
            
            if (afterPrefix.endsWith('.txt')) {
                const body = afterPrefix.substring(0, afterPrefix.length - 4);
                const newBody = body.replace(/\./g, '/');
                rewrittenPathname = before + prefix + newBody + '.txt';
            }
        }

        if (rewrittenPathname !== url.pathname) {
            console.log(`[SW] Rewriting RSC path: ${url.pathname} -> ${rewrittenPathname}`);
            const rewrittenUrl = new URL(url.href);
            rewrittenUrl.pathname = rewrittenPathname;
            request = new Request(rewrittenUrl.toString(), request);
            url = rewrittenUrl;
        }
    }

    // 1. Navigation requests (HTML pages) - NETWORK FIRST so user always gets the latest deployed version on refresh!
    if (request.mode === 'navigate') {
        event.respondWith(networkFirst(request, STATIC_CACHE));
        return;
    }

    // 2. Handle API routes - Network first, cache fallback
    if (url.pathname.startsWith('/api/')) {
        event.respondWith(networkFirst(request, RUNTIME_CACHE));
        return;
    }

    // 3. Handle data files - Stale while revalidate
    if (url.pathname.startsWith('/data/')) {
        event.respondWith(staleWhileRevalidate(request, DATA_CACHE));
        return;
    }

    // 4. Immutable hashed Next.js static assets (_next/static/*) - Cache first
    if (url.pathname.startsWith('/_next/static/')) {
        event.respondWith(cacheFirst(request, STATIC_CACHE));
        return;
    }

    // 5. All other assets - Stale while revalidate with background network update
    event.respondWith(staleWhileRevalidate(request, STATIC_CACHE));
});

/**
 * Cache Strategies
 */

// Cache First: Try cache, fall back to network
async function cacheFirst(request, cacheName) {
    const cachedResponse = await caches.match(request);

    if (cachedResponse) {
        return cachedResponse;
    }

    try {
        const networkResponse = await fetch(request);

        if (networkResponse.ok) {
            const cache = await caches.open(cacheName);
            cache.put(request, networkResponse.clone());
        }

        return networkResponse;
    } catch (error) {
        // Return offline page for navigation requests
        if (request.mode === 'navigate') {
            return caches.match('/offline.html');
        }
        throw error;
    }
}

// Network First: Try network, fall back to cache
async function networkFirst(request, cacheName) {
    try {
        const networkResponse = await fetch(request);

        if (networkResponse.ok) {
            const cache = await caches.open(cacheName);
            cache.put(request, networkResponse.clone());
        }

        return networkResponse;
    } catch (error) {
        const cachedResponse = await caches.match(request);

        if (cachedResponse) {
            return cachedResponse;
        }

        throw error;
    }
}

// Stale While Revalidate: Return cache immediately, update in background
async function staleWhileRevalidate(request, cacheName) {
    const cache = await caches.open(cacheName);
    const cachedResponse = await cache.match(request);

    const fetchPromise = fetch(request).then((networkResponse) => {
        if (networkResponse.ok) {
            cache.put(request, networkResponse.clone());
        }
        return networkResponse;
    });

    if (cachedResponse) {
        // background refresh only: a failed network fetch must not surface as an unhandled rejection
        fetchPromise.catch(() => {});
        return cachedResponse;
    }
    return fetchPromise;
}

/**
 * Background Sync for future offline form submissions
 */
self.addEventListener('sync', (event) => {
    if (event.tag === 'sync-calculations') {
        console.log('[SW] Background sync triggered');
        // Future: sync saved calculations when back online
    }
});

/**
 * Push Notification handler (future feature)
 */
self.addEventListener('push', (event) => {
    if (event.data) {
        const data = event.data.json();

        event.waitUntil(
            self.registration.showNotification(data.title, {
                body: data.body,
                icon: '/icons/icon-192x192.png',
                badge: '/icons/badge-72x72.png'
            })
        );
    }
});

console.log('[SW] Service Worker loaded');
