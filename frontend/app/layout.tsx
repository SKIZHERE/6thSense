import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "6thSense — Call Shield",
  description:
    "Real-time call scam detection. Live multilingual transcription, speaker separation, and contextual risk alerts.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="antialiased bg-slate-950 text-slate-100 min-h-screen">
        {children}
      </body>
    </html>
  );
}
