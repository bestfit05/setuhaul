import type { NextConfig } from "next";

// Operational data must always be read fresh from the database, so component caching stays off and every
// staff page/route is dynamic.
const nextConfig: NextConfig = {
  serverExternalPackages: ["pg"],
  turbopack: {
    rules: {
      // Only the global stylesheet needs Tailwind. Matching "*.css" would also rewrite *.module.css files
      // and silently strip their scoped class names.
      "globals.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
