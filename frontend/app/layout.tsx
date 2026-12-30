import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "YogaOS — кабинет преподавателя",
  description: "Рабочее пространство преподавателя йоги",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="ru">
      <body>{children}</body>
    </html>
  );
}
