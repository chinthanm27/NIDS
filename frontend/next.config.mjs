/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  eslint: { ignoreDuringBuilds: true },
  transpilePackages: ['three'],
  // packaging/build.py: a self-contained server, built beside the normal output
  ...(process.env.NS_PACKAGE ? { output: 'standalone', distDir: '.next-package' } : {}),
};
export default nextConfig;
