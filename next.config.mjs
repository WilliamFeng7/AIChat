/** @type {import('next').NextConfig} */
const mode = process.env.BUILD_MODE ?? "standalone";
console.log("[Next] build mode", mode);

const nextConfig = {
  output: mode,
  experimental: {
    forceSwcTransforms: true,
  },
};

const CorsHeaders = [
  // 前端与本站同源，无需带凭证的跨域；`*` + credentials 是规范禁止的组合，去掉凭证位
  { key: "Access-Control-Allow-Origin", value: "*" },
  { key: "Access-Control-Allow-Methods", value: "*" },
  { key: "Access-Control-Allow-Headers", value: "*" },
  { key: "Access-Control-Max-Age", value: "86400" },
];

nextConfig.headers = async () => [
  {
    source: "/api/:path*",
    headers: CorsHeaders,
  },
];

nextConfig.rewrites = async () => ({
  afterFiles: [
    // Serve the static ChatGPT-like frontend at the root path.
    { source: "/", destination: "/index.html" },
  ],
});

export default nextConfig;
