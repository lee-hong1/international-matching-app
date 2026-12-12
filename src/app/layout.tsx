import type { Metadata, Viewport } from "next";
import "./globals.css";
import { AuthProvider } from "@/contexts/AuthContext";
import { LanguageProvider } from "@/contexts/LanguageContext";

export const metadata: Metadata = {
  title: "GlobalMatch - International Matching Platform | 국제 매칭 플랫폼",
  description: "Meet special connections from around the world. Trusted international matching service connecting Korea, Japan, and China. 전 세계의 특별한 인연을 만나는 신뢰할 수 있는 국제 매칭 서비스.",
  keywords: "international dating, matching, global match, Korea Japan China dating, 국제연애, 매칭, 데이팅, 外国人との出会い, 国际交友",
  authors: [{ name: "GlobalMatch Team" }],
  manifest: "/manifest.json",
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "GlobalMatch",
  },
  formatDetection: {
    telephone: false,
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#9333ea",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="ko">
      <body className="antialiased">
        <LanguageProvider>
          <AuthProvider>
            {children}
          </AuthProvider>
        </LanguageProvider>
        {/* SW 등록 — 프로덕션 전용, 외부 스크립트 없이 inline */}
        {/* JSON.stringify 뒤 HTML 엔티티 이스케이프: </script> 등으로 스크립트 탈출 방지 */}
        <script
          dangerouslySetInnerHTML={{
            __html: `
if ('serviceWorker' in navigator) {
  window.addEventListener('load', function() {
    var buildId = ${JSON.stringify(process.env.NEXT_PUBLIC_BUILD_ID ?? 'v1').replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026')};
    navigator.serviceWorker.register('/sw.js?v=' + buildId, { scope: '/' })
      .catch(function() {});
  });
}
            `.trim(),
          }}
        />
      </body>
    </html>
  );
}
