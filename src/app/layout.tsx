import type { Metadata, Viewport } from "next";
// 20261128 BOOM COMMENT : Court Board faces
// import { Anuphan, Bricolage_Grotesque, Kanit } from "next/font/google";
// 20261128 BOOM ADDON : Rotation v2 faces — Prompt (Thai/Latin) + Sora (figures)
import { Prompt, Sora } from "next/font/google";
import "./globals.css";
// 20261128 BOOM ADDON : Rotation v2 "Night Court" — ring stage, loop track, roster
import "./rotation.css";
import { AdminProvider } from "@/context/AdminContext";
import { ModalProvider } from "@/context/ModalContext";
import { MotionProvider } from "@/components/MotionProvider";

/* 20261128 BOOM COMMENT : Court Board faces (Kanit / Anuphan / Bricolage Grotesque)
// Display — Kanit: bold, sporty Thai + Latin for headings, buttons and names.
const kanit = Kanit({
  variable: "--font-kanit",
  subsets: ["thai", "latin"],
  weight: ["400", "500", "600", "700"],
  display: "swap",
  fallback: ["ui-sans-serif", "system-ui", "sans-serif"],
});

// Body — Anuphan: a modern, very legible Thai text face for hints and
// longer copy at small sizes on phones.
const anuphan = Anuphan({
  variable: "--font-anuphan",
  subsets: ["thai", "latin"],
  display: "swap",
  fallback: ["ui-sans-serif", "system-ui", "sans-serif"],
});

// Numerals & wordmark — Bricolage Grotesque: chunky, characterful figures
// for scores, clocks, queue numbers and the giant board typography.
const bricolage = Bricolage_Grotesque({
  variable: "--font-bricolage",
  subsets: ["latin"],
  display: "swap",
  fallback: ["ui-sans-serif", "system-ui", "sans-serif"],
});
*/

// 20261128 BOOM ADDON : Prompt carries every Thai/Latin word (headings, names,
// buttons); Sora carries clocks, counts and Q numbers.
const prompt = Prompt({
  variable: "--font-prompt",
  subsets: ["thai", "latin"],
  weight: ["400", "500", "600", "700"],
  display: "swap",
  fallback: ["ui-sans-serif", "system-ui", "sans-serif"],
});

const sora = Sora({
  variable: "--font-sora",
  subsets: ["latin"],
  display: "swap",
  fallback: ["ui-sans-serif", "system-ui", "sans-serif"],
});

export const metadata: Metadata = {
  title: "KortQ × KD — คิวแบดมินตัน",
  description: "ระบบจัดคิวก๊วนแบด KHONDEE-TEEBAD แบบเรียลไทม์",
  applicationName: "KortQ",
  appleWebApp: {
    capable: true,
    title: "KortQ",
    // Light theme: dark status-bar text on a light bar.
    // 20261128 BOOM COMMENT : statusBarStyle: "default",
    // 20261128 BOOM ADDON : light status-bar text over the dark Night Court header
    statusBarStyle: "black",
  },
  formatDetection: {
    telephone: false,
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  // 20261128 BOOM COMMENT : themeColor: "#fcf8f1",
  // 20261128 BOOM ADDON : matches the Night Court header
  themeColor: "#0a202a",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="th"
      // 20261128 BOOM COMMENT : className={`${kanit.variable} ${anuphan.variable} ${bricolage.variable} h-full antialiased`}
      // 20261128 BOOM ADDON : Rotation v2 faces
      className={`${prompt.variable} ${sora.variable} h-full antialiased`}
    >
      <body className="min-h-full bg-canvas text-ink">
        {/* The chalk court + light pools live in CSS (body::before / ::after);
            all content is lifted above them. */}
        <div className="relative z-10 min-h-full">
          {/* Framer follows the OS "reduce motion" setting; CSS does the same in globals.css. */}
          <MotionProvider>
            <AdminProvider>
              <ModalProvider>{children}</ModalProvider>
            </AdminProvider>
          </MotionProvider>
        </div>
      </body>
    </html>
  );
}
