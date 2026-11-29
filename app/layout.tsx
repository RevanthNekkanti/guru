import type { Metadata, Viewport } from "next";
import "katex/dist/katex.min.css"; // styles for rendered formulas
import "./globals.css";

export const metadata: Metadata = {
  title: "Guru – AI Study Tutor",
  description: "AI tutor for Telangana/AP Intermediate BiPC & MBiPC and NEET students",
};

export const viewport: Viewport = { width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
