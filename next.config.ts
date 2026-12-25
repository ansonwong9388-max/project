import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // 不暴露框架版本
  poweredByHeader: false,
  // 申请奖项可附 2 MB 的证书（默认上限 1 MB 不够；多留一点给表单本身）
  experimental: { serverActions: { bodySizeLimit: '3mb' } },
  // pdfkit 执行时要从自己的资料夹读字体档，不能被打包
  serverExternalPackages: ["pdfkit", "exceljs"],
  // 基本安全标头（CSP 等部署方式确定后再加）
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Frame-Options", value: "DENY" },
        ],
      },
    ];
  },
};

export default nextConfig;
