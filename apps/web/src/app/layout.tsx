import type { Metadata } from "next";
import "./globals.css";
import { SessionPresence } from '@/components/session-presence';
import { ParticipantLease } from '@/components/participant-lease';

export const metadata: Metadata = {
  title: "实验任务平台",
  description: "多人在线异步协作实验平台",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="zh-CN"
      className="h-full antialiased"
    >
      <body className="min-h-full flex flex-col">
        <ParticipantLease><SessionPresence>{children}</SessionPresence></ParticipantLease>
      </body>
    </html>
  );
}
