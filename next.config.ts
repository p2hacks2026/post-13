import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  output: "export", // 静的サイトとして out/ に書き出す(Cloudflare Pages で公開する)
};

export default nextConfig;
