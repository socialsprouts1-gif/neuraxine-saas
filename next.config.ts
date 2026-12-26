import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  typescript: {
    ignoreBuildErrors: true,
  },
  experimental: {
    serverActions: {
      // A WhatsApp form can carry pictures, which are saved inside the
      // form itself. The default 1 MB refused a form with three of them.
      bodySizeLimit: "3mb",
    },
  },
  async headers() {
    return [
      {
        // The worker must never be cached. A stale one keeps serving an
        // old offline page and cannot be replaced, on every device that
        // already has it — the one mistake here that cannot be undone
        // by shipping again.
        source: "/sw.js",
        headers: [
          { key: "Content-Type", value: "application/javascript; charset=utf-8" },
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Content-Security-Policy", value: "default-src 'self'; script-src 'self'" },
        ],
      },
    ];
  },
};

export default nextConfig;
