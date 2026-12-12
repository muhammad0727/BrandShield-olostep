import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  devIndicators: false, // keep the "N" badge out of demo recordings
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
