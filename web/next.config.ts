import type { NextConfig } from "next";

// Operational data must always be read fresh from the database, so component caching stays off and every
// staff page/route is dynamic.
const nextConfig: NextConfig = {
  serverExternalPackages: ["pg"],
  turbopack: {
    rules: {
      // Tailwind processes plain stylesheets only. Running it on *.module.css would strip their scoped class
      // names (the Slot planner rendered unstyled), so CSS modules are excluded explicitly.
      "*.css": {
        condition: { not: { path: /\.module\.css$/ } },
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
