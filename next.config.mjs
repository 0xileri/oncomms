/**
 * Headers sent with every response.
 * The content security policy only limits framing, plugins, <base> and where forms post. It does not
 * list script or style sources: Next's inline scripts and the video player's inline styles would need
 * a per-request nonce, and a policy that gets that wrong stops the player.
 */
const securityHeaders = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Content-Security-Policy', value: "frame-ancestors 'none'; base-uri 'self'; object-src 'none'; form-action 'self'" },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
];

/** @type {import('next').NextConfig} */
const nextConfig = {
  // The video renderer ships native binaries; load it from node_modules at run time.
  serverExternalPackages: ['@remotion/renderer', '@remotion/bundler'],
  poweredByHeader: false,
  async headers() {
    return [{ source: '/:path*', headers: securityHeaders }];
  },
};
export default nextConfig;
