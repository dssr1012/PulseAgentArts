/** @type {import("next").NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  images: {
    domains: ["lh3.googleusercontent.com", "localhost"],
  },
  allowedDevOrigins: ["176.52.136.88", "159.138.118.60", "pulseexpends.duckdns.org"],
  async rewrites() {
    return [
      {
        source: "/api/v1/:path*",
        destination: `${process.env.BACKEND_URL || "http://localhost:3000"}/api/v1/:path*`,
      },
    ];
  },
};

module.exports = nextConfig;
