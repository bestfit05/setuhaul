import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "SetuHaul Operations",
  description: "Driver exceptions and dock booking for SetuHaul Logistics",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full bg-slate-50 text-slate-900">{children}</body>
    </html>
  );
}
