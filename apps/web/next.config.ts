import type { NextConfig } from 'next';

const api = process.env.API_INTERNAL_URL ?? 'http://localhost:4000';

const config: NextConfig = {
  // Standalone output (used by the Docker image) needs symlinks, which Windows blocks without Developer Mode.
  output: process.platform === 'win32' ? undefined : 'standalone',
  reactStrictMode: true,
  poweredByHeader: false,
  // Same-origin API: browser → Next → NestJS. Keeps auth cookies first-party and HTTP-only.
  async rewrites() {
    return [
      { source: '/api/v1/:path*', destination: `${api}/api/v1/:path*` },
      { source: '/api/docs', destination: `${api}/api/docs` },
      { source: '/api/docs/:path*', destination: `${api}/api/docs/:path*` },
    ];
  },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
        ],
      },
    ];
  },
};

export default config;
