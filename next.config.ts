import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

const withNextIntl = createNextIntlPlugin("./i18n/request.ts");

// The dev-mode badge sits over the tablet screens; nothing in it is needed day to day.
// Forms send camera photos (six at intake) and finding videos through server actions,
// so the 1 MB default is far too small; lib/files still limits each file (plan 04, C31).
const nextConfig: NextConfig = {
  devIndicators: false,
  experimental: { serverActions: { bodySizeLimit: "100mb" } },
};

export default withNextIntl(nextConfig);
