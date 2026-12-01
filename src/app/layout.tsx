import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Kharcha",
  description: "Split shared expenses with friends from Claude or any MCP client, and settle up with UPI links.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen font-sans">{children}</body>
    </html>
  );
}
