import type { NextConfig } from "next";

const basePath = process.env.NEXT_PUBLIC_BASE_PATH || "";
const isCafe24Export = process.env.CAFE24_EXPORT === "1";

const nextConfig: NextConfig = {
  ...(basePath
    ? {
        basePath,
        assetPrefix: basePath,
      }
    : {}),
  ...(isCafe24Export
    ? {
        output: "export" as const,
        trailingSlash: true,
      }
    : {}),
  images: {
    unoptimized: true,
  },
  poweredByHeader: false,
  // 정적 내보내기(cafe24)에서는 headers()를 쓸 수 없다. 서버로 배포할 때만 보안 헤더를 붙인다.
  ...(isCafe24Export
    ? {}
    : {
        async headers() {
          return [
            {
              source: "/:path*",
              headers: [
                // 다른 사이트가 이 사이트를 프레임에 넣어 클릭을 가로채지 못하게 한다.
                { key: "X-Frame-Options", value: "DENY" },
                { key: "Content-Security-Policy", value: "frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'" },
                { key: "X-Content-Type-Options", value: "nosniff" },
                { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
                { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
                { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
              ],
            },
            // 관리자 화면과 API 응답은 공유 캐시나 검색 엔진에 남지 않게 한다.
            { source: "/admin/:path*", headers: [{ key: "Cache-Control", value: "no-store" }, { key: "X-Robots-Tag", value: "noindex, nofollow" }] },
            { source: "/api/:path*", headers: [{ key: "Cache-Control", value: "no-store" }, { key: "X-Robots-Tag", value: "noindex" }] },
          ];
        },
      }),
};

export default nextConfig;
