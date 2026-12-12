import type { NextConfig } from "next";

const isDev = process.env.NODE_ENV === "development";
// Stable IDs in dev avoid spurious HMR invalidation from config reloads.
const buildTimestamp = isDev ? "dev" : new Date().toISOString();
const buildId = isDev ? "dev-local" : `build-${Date.now()}`;

const nextConfig: NextConfig = {
  ...(isDev ? {} : { output: 'export' }),
  trailingSlash: true,
  // @ts-ignore
  allowedDevOrigins: ['127.0.0.1', 'localhost', '127.0.0.1:3000', 'localhost:3000'],
  env: {
    BUILD_ID: buildId,
    NEXT_PUBLIC_BUILD_ID: buildId,
    NEXT_PUBLIC_BUILD_TIMESTAMP: buildTimestamp,
  },
  generateBuildId: async () => buildId,
  typescript: {
    ignoreBuildErrors: true,
  },
  images: {
    unoptimized: true,
  },
  experimental: {
    optimizePackageImports: ['lucide-react', 'framer-motion', 'three', '@react-three/fiber', '@react-three/drei'],
    // keep the production webpack build within ~6 GB (large CAD/3D dependency graph)
    webpackMemoryOptimizations: true,
    cpus: 2,
  },
  logging: {
    fetches: {
      fullUrl: true,
    },
  },
  // To use webpack config in Next.js 16/Turbopack, we explicitly declare turbopack empty or use --webpack
  turbopack: {},
  webpack: (config: any, { isServer, dev }: { isServer: boolean; dev: boolean }) => {
    if (!isServer) {
      config.resolve.fallback = {
        ...config.resolve.fallback,
        fs: false,
        path: (() => { try { return require.resolve('path-browserify'); } catch { return false; } })(),
        url: (() => { try { return require.resolve('url'); } catch { return false; } })(),
        module: false,
        'a': false,
      };
      // planegcs' Emscripten loader has a Node-only `new URL("./", import.meta.url)` branch that webpack
      // tries to resolve as an asset; the browser passes locateFile('/planegcs.wasm'), so skip URL parsing
      // for that one file only (workers elsewhere still use new URL(..., import.meta.url)).
    }
    config.module.rules.push({ test: /planegcs[\\/]dist[\\/]planegcs_dist[\\/]planegcs\.js$/, parser: { url: false } });
    if (dev) {
      config.watchOptions = {
        ...config.watchOptions,
        ignored: [
          '**/.next/**',
          '**/node_modules/**',
          '**/scripts/**',
          '**/data/reference_books/**',
          '**/.next_old_*/**',
        ],
      };
    }
    return config;
  },
};

export default nextConfig;
