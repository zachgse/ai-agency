import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // The Agent SDK spawns Claude Code as a subprocess: load it from node_modules, don't bundle it.
  serverExternalPackages: ['@anthropic-ai/claude-agent-sdk'],
};

export default nextConfig;
