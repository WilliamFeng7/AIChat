/** @type {import('next').NextConfig} */
const mode = process.env.BUILD_MODE ?? "standalone";
console.log("[Next] build mode", mode);

const nextConfig = {
  output: mode,
  devIndicators: false,
};

nextConfig.rewrites = async () => ({
  afterFiles: [
    // Keep the public entry separate from the session-checked conversation shell.
    { source: "/", destination: "/login.html" },
    { source: "/chat", destination: "/index.html" },
  ],
});

export default nextConfig;
