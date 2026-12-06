/**
 * Inline <head> script: recovers from a failed JS chunk download (ChunkLoadError) by reloading
 * the page once. It runs before any app chunk, so it also covers a failed root-layout chunk, which
 * the React-side hook (use-chunk-error-fix) can never see because it lives inside that layout.
 * A sessionStorage stamp allows at most one reload per 30 s, so a page that keeps failing (offline,
 * stalled connection) does not reload forever.
 */
export const CHUNK_RECOVERY_SCRIPT = `(function(){var K='alucalc-chunk-reload';function bad(m){return typeof m==='string'&&(m.indexOf('ChunkLoadError')>=0||m.indexOf('Loading chunk')>=0||m.indexOf('Loading CSS chunk')>=0)}function heal(m){if(!bad(m))return;try{var t=+sessionStorage.getItem(K)||0;if(Date.now()-t<30000)return;sessionStorage.setItem(K,String(Date.now()))}catch(e){return}location.reload()}addEventListener('error',function(e){heal((e.error&&(e.error.name+': '+e.error.message))||e.message)});addEventListener('unhandledrejection',function(e){var r=e.reason;heal(r&&(r.name+': '+r.message))})})();`;
