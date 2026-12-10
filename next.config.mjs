/** @type {import('next').NextConfig} */
const nextConfig = {
  // The video renderer ships native binaries; load it from node_modules at run time.
  serverExternalPackages: ['@remotion/renderer', '@remotion/bundler'],
};
export default nextConfig;
