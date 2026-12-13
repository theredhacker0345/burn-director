import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["@napi-rs/canvas", "ws", "obs-websocket-js", "@openuidev/react-lang"],
  allowedDevOrigins: ["preview-chat-75e8ce9e-ad05-4f99-9820-eeb1531d813c.space-z.ai"],
};

export default nextConfig;
