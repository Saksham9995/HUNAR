import type { Metadata, Viewport } from "next";
import "./globals.css";
import { I18nProvider } from "@/lib/i18n";
import { AppProvider } from "@/lib/app-context";
import { Navbar } from "@/components/Navbar";

export const metadata: Metadata = {
  title: "Hunar — Your Neighbour, On Demand",
  description:
    "On-demand verified plumbers, electricians, carpenters, cooks, cleaners & appliance technicians in your neighbourhood.",
  manifest: "/manifest.json",
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "Hunar",
  },
};

export const viewport: Viewport = {
  themeColor: "#111827",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen flex flex-col pb-16 md:pb-0">
        <I18nProvider>
          <AppProvider>
            <Navbar />
            <main className="flex-1">{children}</main>
          </AppProvider>
        </I18nProvider>
      </body>
    </html>
  );
}
