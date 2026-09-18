import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Nidalheim — Administration",
  description: "Console d'administration Nidalheim : services, joueurs, infrastructure.",
  robots: { index: false, follow: false },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="fr" dir="ltr" suppressHydrationWarning>
      <body className="min-h-screen bg-[#0a0a0f] text-[#eaeaea] antialiased">{children}</body>
    </html>
  );
}
