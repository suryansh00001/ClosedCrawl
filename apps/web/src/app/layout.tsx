import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "ClosedCrawl — Self-Hosted Multiplayer for Coding Agents",
  description:
    "Self-hosted real-time session sharing, hybrid team memory, Agent Board, and MCP server for coding agents.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="dark">
      <body className="min-h-screen bg-zinc-950 text-zinc-100 antialiased">{children}</body>
    </html>
  );
}
