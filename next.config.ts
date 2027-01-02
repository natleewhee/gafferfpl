import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Next does not trace a computed path like `gw${n}.json` from a route
  // handler, so force the committed forecast data (KTD5) and the Top 1k
  // effective-ownership snapshots (data/eo/top1k-gw{N}.json) into the
  // /api/live serverless bundle, and the forecasts into the league routes'.
  outputFileTracingIncludes: {
    "/api/live": ["data/forecast/**/*", "data/eo/**/*"],
    "/api/league": ["data/forecast/**/*"],
    "/api/league/squad": ["data/forecast/**/*"],
    "/api/rebuild/due": ["data/forecast/**/*"],
  },
};

export default nextConfig;
