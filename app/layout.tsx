import type { Metadata } from "next";
import { VT323 } from "next/font/google";
import type { ReactNode } from "react";
import "./globals.css";

// ビルド時にダウンロードして同梱されるので、撮影現場がオフラインでも表示できる
const vt323 = VT323({ weight: "400", subsets: ["latin"], variable: "--font-term" });

export const metadata: Metadata = {
  title: "SVYAZ-7 :: SECURE LINE 07",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={vt323.variable}>
      <body>{children}</body>
    </html>
  );
}
