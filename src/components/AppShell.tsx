import React, { useState } from "react";
import {
  BookOpen,
  Calendar,
  ChevronDown,
  Home,
  Layers,
  LogOut,
  Menu,
  Moon,
  Plus,
  Settings,
  Sparkles,
  Sun,
  Users,
  X,
} from "lucide-react";
import { formatInitials, isAdminRole, ROLE_LABELS } from "../lib/format";
import type { AppSection, Membership, User } from "../types";
import { Button } from "./ui";

const NAV_ITEMS: Array<{
  id: AppSection;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  adminOnly?: boolean;
}> = [
  { id: "today", label: "Сегодня", icon: Home },
  { id: "schedule", label: "Расписание", icon: Calendar },
  { id: "students", label: "Ученики", icon: Users },
  { id: "classes", label: "Занятия и атлас", icon: Layers },
  { id: "library", label: "Библиотека студии", icon: BookOpen },
  { id: "assistant", label: "Репетитор и группы", icon: Sparkles },
  { id: "settings", label: "Админка", icon: Settings, adminOnly: true },
];

export const SECTION_TITLES: Record<AppSection, string> = {
  today: "Сегодня",
  schedule: "Расписание",
  students: "Ученики",
  classes: "Занятия и атлас",
  library: "Библиотека студии",
  assistant: "Репетитор и группы",
  settings: "Админка",
};

export function AppShell({
  user,
  studio,
  memberships,
  section,
  dark,
  topBarAction,
  breadcrumbSuffix,
  scopedTeacher,
  onExitTeacherScope,
  onToggleTheme,
  onNavigate,
  onSwitchStudio,
  onManageStudios,
  onLogout,
  children,
}: {
  user: User;
  studio: Membership;
  memberships: Membership[];
  section: AppSection;
  dark: boolean;
  topBarAction?: React.ReactNode;
  breadcrumbSuffix?: string;
  scopedTeacher?: { id: string; name: string } | null;
  onExitTeacherScope?: () => void;
  onToggleTheme: () => void;
  onNavigate: (next: AppSection) => void;
  onSwitchStudio: (orgId: string) => void;
  onManageStudios: () => void;
  onLogout: () => void;
  children: React.ReactNode;
}) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [studioMenuOpen, setStudioMenuOpen] = useState(false);
  const isAdmin = isAdminRole(studio.role);

  const visibleNav = NAV_ITEMS.filter((item) => !item.adminOnly || (isAdmin && !scopedTeacher));

  const sidebarContent = (
    <div className="flex h-full flex-col gap-6 p-4">
      <div className="flex items-center justify-between px-2 pt-1">
        <button
          type="button"
          onClick={() => {
            onNavigate("today");
            setMobileOpen(false);
          }}
          className="inline-flex items-center gap-2.5 text-ink whitespace-nowrap shrink-0 cursor-pointer"
        >
          <span className="grid h-7 w-7 place-items-center rounded-md bg-accent text-white">
            <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round">
              <path d="M12 4.5c3.2 4.4 5 7.4 5 10a5 5 0 0 1-10 0c0-2.6 1.8-5.6 5-10Z" />
              <path d="M12 9.5v9.5" strokeLinecap="round" opacity="0.65" />
            </svg>
          </span>
          <span className="font-serif text-[22px] font-semibold tracking-tight leading-none">YogaOS</span>
        </button>
        <button
          type="button"
          onClick={() => setMobileOpen(false)}
          aria-label="Закрыть меню"
          className="lg:hidden grid h-8 w-8 place-items-center rounded-lg text-ink-muted hover:bg-surface-subtle cursor-pointer"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="relative">
        <button
          type="button"
          onClick={() => setStudioMenuOpen((o) => !o)}
          className="flex w-full items-center gap-2.5 rounded-lg border border-line bg-surface px-2.5 py-2 text-left hover:border-line-strong cursor-pointer"
        >
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-md bg-accent-soft text-xs font-semibold text-accent-ink">
            {formatInitials(studio.name)}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-xs font-semibold text-ink">{studio.name}</span>
            <span className="block truncate text-[11px] text-ink-subtle">
              {scopedTeacher
                ? `Поток: ${scopedTeacher.name}`
                : studio.role === "teacher"
                  ? "Изолированный поток"
                  : ROLE_LABELS[studio.role]}
            </span>
          </span>
          <ChevronDown className={`h-4 w-4 shrink-0 text-ink-subtle transition-transform ${studioMenuOpen ? "rotate-180" : ""}`} />
        </button>

        {studioMenuOpen ? (
          <div className="absolute left-0 right-0 top-[calc(100%+6px)] z-30 rounded-lg border border-line bg-surface p-1 shadow-sm">
            {memberships.map((m) => (
              <button
                key={m.organization_id}
                type="button"
                onClick={() => {
                  onSwitchStudio(m.organization_id);
                  setStudioMenuOpen(false);
                }}
                className={`flex w-full items-center justify-between rounded-md px-2.5 py-2 text-left text-xs cursor-pointer ${
                  m.organization_id === studio.organization_id
                    ? "bg-accent-soft text-accent-ink font-semibold"
                    : "text-ink hover:bg-surface-subtle"
                }`}
              >
                <span className="truncate">{m.name}</span>
                <span className="ml-2 shrink-0 text-[11px] text-ink-subtle">{ROLE_LABELS[m.role]}</span>
              </button>
            ))}
            <div className="my-1 border-t border-line" />
            <button
              type="button"
              onClick={() => {
                setStudioMenuOpen(false);
                onManageStudios();
              }}
              className="flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-xs font-medium text-ink-muted hover:bg-surface-subtle hover:text-ink cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              Новая студия или код
            </button>
          </div>
        ) : null}
      </div>

      <nav aria-label="Разделы студии" className="grid gap-0.5">
        {visibleNav.map((item) => {
          const Icon = item.icon;
          const active = section === item.id;
          return (
            <button
              key={item.id}
              type="button"
              aria-current={active ? "page" : undefined}
              onClick={() => {
                onNavigate(item.id);
                setMobileOpen(false);
              }}
              className={`flex h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-sm whitespace-nowrap shrink-0 cursor-pointer ${
                active
                  ? "bg-accent-soft text-accent-ink font-semibold"
                  : "text-ink-muted hover:bg-surface-subtle hover:text-ink font-medium"
              }`}
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}
      </nav>

      <div className="mt-auto border-t border-line pt-3 space-y-2">
        <button
          type="button"
          onClick={onToggleTheme}
          className="flex h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-xs font-medium text-ink-muted hover:bg-surface-subtle hover:text-ink cursor-pointer"
        >
          {dark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          <span>{dark ? "Светлая тема" : "Тёмная тема"}</span>
        </button>

        <div className="flex items-center gap-2.5 px-1.5 pt-1">
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-surface-subtle border border-line text-[11px] font-semibold text-ink">
            {formatInitials(user.full_name)}
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-xs font-semibold text-ink">{user.full_name}</p>
            <p className="truncate text-[11px] text-ink-subtle">{user.email}</p>
          </div>
          <button
            type="button"
            onClick={onLogout}
            title="Выйти"
            aria-label="Выйти"
            className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-ink-muted hover:bg-surface-subtle hover:text-ink cursor-pointer"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-canvas text-ink flex">
      {/* Desktop sidebar */}
      <aside className="hidden lg:block w-[248px] shrink-0 border-r border-line bg-surface sticky top-0 h-screen">
        {sidebarContent}
      </aside>

      {/* Mobile drawer */}
      {mobileOpen ? (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-black/40" onClick={() => setMobileOpen(false)} />
          <aside className="relative z-10 w-[264px] max-w-[82vw] bg-surface border-r border-line h-full">
            {sidebarContent}
          </aside>
        </div>
      ) : null}

      <div className="min-w-0 flex-1 flex flex-col">
        <header className="sticky top-0 z-20 flex h-14 items-center justify-between gap-4 border-b border-line bg-canvas/95 px-4 sm:px-6 lg:px-8 backdrop-blur-sm">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Открыть меню"
              className="lg:hidden grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-line bg-surface text-ink cursor-pointer"
            >
              <Menu className="h-4 w-4" />
            </button>
            <div className="flex min-w-0 items-center gap-2 text-sm whitespace-nowrap">
              <span className="hidden sm:inline text-ink-subtle truncate max-w-[160px]">{studio.name}</span>
              <span className="hidden sm:inline text-ink-subtle" aria-hidden="true">/</span>
              <span className="font-semibold text-ink truncate">{SECTION_TITLES[section]}</span>
              {breadcrumbSuffix ? (
                <>
                  <span className="text-ink-subtle" aria-hidden="true">/</span>
                  <span className="text-ink-muted truncate max-w-[180px]">{breadcrumbSuffix}</span>
                </>
              ) : null}
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {scopedTeacher && onExitTeacherScope ? (
              <div className="flex items-center gap-2.5">
                <span className="hidden md:inline text-xs text-ink-muted whitespace-nowrap">
                  Поток тренера: <span className="font-medium text-ink">{scopedTeacher.name}</span>
                </span>
                <Button size="sm" variant="secondary" onClick={onExitTeacherScope}>
                  Вернуться в админку
                </Button>
              </div>
            ) : null}
            {topBarAction}
          </div>
        </header>

        <main className="flex-1 px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
          <div className="mx-auto w-full max-w-[1220px]">{children}</div>
        </main>
      </div>
    </div>
  );
}
