import type { NextConfig } from "next";
import { withWorkflow } from "workflow/next";

// Local preview only: with LOCAL_LIVE_PROXY set, the dev server serves the Pipeline login like production does and forwards API calls to the live site.
const liveProxy = process.env.LOCAL_LIVE_PROXY;

const nextConfig: NextConfig = {
  basePath: "/ppc",
  ...(liveProxy ? {
    rewrites: async () => ({
      beforeFiles: [
        { source: "/", destination: "http://localhost:3000/ppc/pipeline.html", basePath: false as const },
        { source: "/js/:path*", destination: "http://localhost:3000/ppc/js/:path*", basePath: false as const },
        { source: "/css/:path*", destination: "http://localhost:3000/ppc/css/:path*", basePath: false as const },
        { source: "/api/:path*", destination: `${liveProxy}/api/:path*`, basePath: false as const },
        { source: "/ppc/api/:path*", destination: `${liveProxy}/ppc/api/:path*`, basePath: false as const },
      ],
      afterFiles: [],
      fallback: [],
    }),
  } : {}),
};

export default withWorkflow(nextConfig);
