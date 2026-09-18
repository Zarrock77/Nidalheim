import type { Metadata } from "next";
import "./globals.css";
import { Navigation } from "@/components/Layout/Navigation";
import { Footer } from "@/components/Layout/Footer";
import { AuthProvider } from "@/lib/auth/AuthContext";

export const metadata: Metadata = {
  title: {
    default: "Nidalheim",
    template: "%s: Nidalheim",
  },
  metadataBase: new URL("https://www.nidalheim.com"),
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="antialiased">
        <AuthProvider>
          <div className="min-h-screen bg-background text-foreground">
            <Navigation />
            {children}
            <Footer />
          </div>
        </AuthProvider>
      </body>
    </html>
  );
}
