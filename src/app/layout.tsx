import type { Metadata, Viewport } from "next";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { Fraunces, Source_Sans_3 } from "next/font/google";
import { CrewAppShell } from "@/components/crew-app-shell";
import { readSession, SESSION_COOKIE } from "@/lib/crew-auth";
import { isPublicCrewPath } from "@/lib/public-paths";
import "./globals.css";

const sans = Source_Sans_3({
  subsets: ["latin"],
  variable: "--font-source",
});

const display = Fraunces({
  subsets: ["latin"],
  variable: "--font-fraunces",
});

export const metadata: Metadata = {
  title: {
    default: "Crew Schedule",
    template: "%s · Crew Schedule",
  },
  description: "Tower Arctic LTD. crew rotations, travel, and site assignments.",
};

// Phones: fit the screen, no pinch-zoom on tap, room for the notch and home bar.
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#ffffff",
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const path = (await headers()).get("x-pathname") || "";
  if (path && !isPublicCrewPath(path)) {
    const jar = await cookies();
    const session = readSession(jar.get(SESSION_COOKIE)?.value);
    if (!session) redirect(`/sign-in?next=${encodeURIComponent(path)}`);
  }

  return (
    <html lang="en" className={`${sans.variable} ${display.variable} h-full`}>
      <body className="min-h-full flex flex-col">
        <CrewAppShell>{children}</CrewAppShell>
      </body>
    </html>
  );
}
