import type { NextConfig } from "next";

const backendUrl =
  process.env.NEXT_PUBLIC_URL_BACKEND || "http://127.0.0.1:8000";
const isDev = process.env.NODE_ENV === "development";
// Server-side rewrite trong môi trường dev gọi thẳng backend nội bộ 127.0.0.1:8000
// để tránh vòng qua Tailscale HTTPS proxy (gây `Error: socket hang up` với các API AI chạy lâu).
// DPoP trên backend ghim origin theo PUBLIC_API_URL nên vẫn xác thực 100% bình thường.
const rewriteBackendUrl =
  process.env.INTERNAL_BACKEND_URL ||
  (isDev ? "http://127.0.0.1:8000" : backendUrl);

function parseCspUrl(value: string | undefined, protocols: readonly string[]) {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    if (
      protocols.includes(url.protocol) &&
      /^[a-z0-9.:[\]-]+$/i.test(url.hostname) &&
      !url.username &&
      !url.password
    ) {
      return url;
    }
  } catch {
    // Only valid configured URLs can contribute CSP sources.
  }
}

const backend = parseCspUrl(backendUrl, ["https:", "http:"]);
const socket = parseCspUrl(
  process.env.NEXT_PUBLIC_URL_BACKEND_WS || "ws://127.0.0.1:8000",
  ["wss:", "ws:"],
);
const derivedSocket = backend?.origin.replace(/^http/, "ws");
const frontendUrl = parseCspUrl(
  process.env.NEXT_PUBLIC_URL_FRONTEND || "http://localhost:3000",
  ["https:", "http:"],
);
const canonicalLocalOrigin = (frontendUrl?.origin || "http://localhost:3000").replace(
  /^(https?:\/\/)(?:127\.0\.0\.1|\[::1\]|::1)(:\d+)?$/i,
  "$1localhost$2",
);
const shouldRedirectLoopbackIp =
  isDev || /^https?:\/\/localhost(?::\d+)?$/i.test(canonicalLocalOrigin);
const devSocket = isDev
  ? parseCspUrl(canonicalLocalOrigin, ["https:", "http:"])
      ?.origin.replace(/^http/, "ws")
  : undefined;
const assetOrigins = (process.env.CSP_ASSET_ORIGINS ?? "")
  .split(",")
  .flatMap((value) => parseCspUrl(value.trim(), ["https:"])?.origin ?? []);
const avatarOrigins = ["https://lh3.googleusercontent.com", "https://avatars.githubusercontent.com"];
const optimizedImageOrigins = [...new Set([...avatarOrigins, ...assetOrigins])];
const reportUrl = parseCspUrl(process.env.CSP_REPORT_URL, ["https:"]);
const reportEndpoint =
  reportUrl && !reportUrl.search && !reportUrl.hash && !/[;,]/.test(reportUrl.href)
    ? reportUrl.href
    : undefined;
const googleSignIn = "https://accounts.google.com/gsi/";
const youtube = "https://www.youtube.com";

const cspDirectives: Record<string, (string | undefined)[]> = {
  "default-src": ["'self'"],
  "script-src": [
    "'self'", "'unsafe-inline'", isDev ? "'unsafe-eval'" : undefined,
    `${googleSignIn}client`, `${youtube}/iframe_api`, `${youtube}/s/player/`,
  ],
  "style-src": ["'self'", "'unsafe-inline'", `${googleSignIn}style`],
  "img-src": [
    "'self'", "blob:", "data:", backend?.origin, ...assetOrigins,
    ...avatarOrigins, "https://ui-avatars.com", "https://placehold.co",
  ],
  "font-src": ["'self'"],
  "connect-src": [
    "'self'", backend?.origin, socket?.origin, derivedSocket, devSocket,
    googleSignIn, "https://provinces.open-api.vn",
  ],
  "media-src": ["'self'", "blob:", backend?.origin, ...assetOrigins],
  "frame-src": [googleSignIn, `${youtube}/embed/`],
  "object-src": ["'none'"],
  "base-uri": ["'self'"],
  "frame-ancestors": ["'none'"],
  "form-action": ["'self'"],
};

if (reportEndpoint) {
  cspDirectives["report-uri"] = [reportEndpoint];
  cspDirectives["report-to"] = ["maymay-csp"];
}

const csp = Object.entries(cspDirectives)
  .map(([directive, values]) => [directive, ...new Set(values.filter(Boolean))].join(" "))
  .join("; ");

const nextConfig: NextConfig = {
  output: "standalone",
  // Cho phép mở dev server từ localhost/127.0.0.1 và thiết bị khác qua IP LAN/Tailscale.
  allowedDevOrigins: [
    "127.0.0.1",
    "localhost",
    "192.168.100.36",
    "100.94.151.7",
    "macbook-pro-7.tail6d3a82.ts.net",
    "*.ngrok-free.app",
    "*.ngrok-free.dev",
    "*.ngrok.app",
    "*.ngrok.io",
  ],
  distDir: process.env.NEXT_DIST_DIR || ".next",
  // cacheComponents: true,
  // reactCompiler: true,
  env: {
    NEXT_PUBLIC_OPTIMIZED_STUDY_IMAGE_ORIGINS: optimizedImageOrigins.join(","),
  },
  images: {
    remotePatterns: optimizedImageOrigins.map((origin) => {
      const { hostname, port } = new URL(origin);
      return { protocol: "https", hostname, port, pathname: "/**" };
    }),
  },
  async headers() {
    const headers = [
      { key: "Content-Security-Policy-Report-Only", value: csp },
      { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
      { key: "X-Content-Type-Options", value: "nosniff" },
      {
        key: "Permissions-Policy",
        value: "camera=(), geolocation=(), microphone=(self), payment=()",
      },
    ];
    if (reportEndpoint) {
      headers.push({ key: "Reporting-Endpoints", value: `maymay-csp="${reportEndpoint}"` });
    }
    if (process.env.NODE_ENV === "production") {
      headers.push({ key: "Strict-Transport-Security", value: "max-age=31536000" });
    }
    return [
      { source: "/:path*", headers },
      {
        source: "/auth/github/callback",
        headers: [
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "Cache-Control", value: "no-store" },
        ],
      },
    ];
  },
  async redirects() {
    // YouTube từ chối nhúng video khi origin là địa chỉ IP (127.0.0.1 / [::1]) -> "This video is unavailable" (Error 153).
    // Lưu ý: Trong Next.js, điều kiện `type: "host"` tự bỏ số cổng (:3000) nên phải khớp đúng hostname `127.0.0.1` / `[::1]`.
    // Chỉ redirect yêu cầu điều hướng trang từ trình duyệt (`Accept: text/html`) để không làm gãy healthcheck nội bộ (`wget http://127.0.0.1:3000/login`) hay API/static.
    if (!shouldRedirectLoopbackIp) return [];
    return [
      {
        source: "/:path*",
        has: [
          { type: "host", value: "127.0.0.1" },
          { type: "header", key: "accept", value: ".*text/html.*" },
        ],
        destination: `${canonicalLocalOrigin}/:path*`,
        permanent: false,
      },
      {
        source: "/:path*",
        has: [
          { type: "host", value: "[::1]" },
          { type: "header", key: "accept", value: ".*text/html.*" },
        ],
        destination: `${canonicalLocalOrigin}/:path*`,
        permanent: false,
      },
    ];
  },
  async rewrites() {
    return [
      {
        source: "/api/v1/:path*",
        destination: `${rewriteBackendUrl}/api/v1/:path*`, // Tránh nhân đôi /api/v1/v1/* cho các callback URL
      },
      {
        source: "/api/:path*",
        destination: `${rewriteBackendUrl}/api/v1/:path*`, // Proxy /api/* -> backend/api/v1/*
      },
    ];
  },
  experimental: {
    mcpServer: true,
    proxyTimeout: 180_000,
    optimizePackageImports: [
      "pulsoicon-react",
      "@radix-ui/react-dropdown-menu",
      "@radix-ui/react-hover-card",
      "@radix-ui/react-navigation-menu",
      "framer-motion",
      "@tanstack/react-query",
      "@dnd-kit/core",
      "@dnd-kit/sortable",
      "chart.js",
      "react-chartjs-2",
    ],
  },
};

export default nextConfig;
