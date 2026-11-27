const withSerwist = require('@serwist/next').default({
  swSrc: 'src/app/sw.ts',
  swDest: 'public/sw.js',
  disable: process.env.NODE_ENV === 'development',
});

const cloudRun = process.env.FIELDMAPPER_CLOUD_RUN === '1';
const stagingAPI = cloudRun ? new URL(process.env.NEXT_PUBLIC_SUPABASE_URL) : null;

/** @type {import('next').NextConfig} */
const nextConfig = {
  ...(cloudRun && { output: 'standalone' }),
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: stagingAPI?.hostname ?? '*.supabase.co',
        ...(stagingAPI && { port: stagingAPI.port }),
        pathname: (stagingAPI?.pathname.replace(/\/$/, '') ?? '') + '/storage/v1/object/public/**',
      },
    ],
  },
  experimental: {
    serverActions: {
      bodySizeLimit: '10mb',
    },
    // Next 14 uses experimental.serverComponentsExternalPackages. The Next 15
    // top-level `serverExternalPackages` key is unrecognized here (logged a
    // warning on every build/start), so `sharp` belongs in this array.
    serverComponentsExternalPackages: ['isomorphic-dompurify', 'sharp'],
  },
};

module.exports = withSerwist(nextConfig);
