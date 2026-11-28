import type { NextConfig } from "next";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const internalApiUrl = (process.env.INTERNAL_API_URL || "http://localhost:4000").replace(/\/+$/, "");
const here = dirname(fileURLToPath(import.meta.url));

const nextConfig: NextConfig = {
  ...(process.env.NEXT_OUTPUT_STANDALONE === "1"
    ? {
        output: "standalone" as const,
        outputFileTracingRoot: resolve(here, "../.."),
      }
    : {}),
  async rewrites() {
    return [
      {
        source: "/api/:path*",
        destination: `${internalApiUrl}/api/:path*`,
      },
      {
        source: "/mcp",
        destination: `${internalApiUrl}/mcp`,
      },
      {
        source: "/health",
        destination: `${internalApiUrl}/health`,
      },
    ];
  },
};

export default nextConfig;
