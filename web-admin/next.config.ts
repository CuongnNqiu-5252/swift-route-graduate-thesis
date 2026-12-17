import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  experimental: {
    optimizePackageImports: [
      "@xyflow/react",
      "@tanstack/react-table",
      "@radix-ui/react-dialog",
      "@radix-ui/react-dropdown-menu",
      "@radix-ui/react-select",
      "@radix-ui/react-tabs",
      "@tiptap/core",
      "@tiptap/react",
    ],
  },
};

export default nextConfig;
