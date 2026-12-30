import React, { useCallback, useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import {
  apiRequest, clearTokens, getDemoSession, isSignedIn, logoutApi, rememberCurrentSession, restoreBrowserSession,
  setOnExpired, setTeacherScope, switchDemoRole,
} from "./lib/api";
import { isAdminRole, ROLE_LABELS } from "./lib/format";
import type { AppSection, Membership, Role, User } from "./types";
import { AppShell } from "./components/AppShell";
import { Button } from "./components/ui";
import { LoginPage, StudioEntryPage } from "./pages/AccessPage";
import { TodayPage } from "./pages/TodayPage";
import { SchedulePage } from "./pages/SchedulePage";
import { StudentsPage } from "./pages/StudentsPage";
import { ClassesPage } from "./pages/ClassesPage";
import { LibraryPage } from "./pages/LibraryPage";
import { AssistantPage } from "./pages/AssistantPage";
import { StudioSettingsPage } from "./pages/StudioSettingsPage";
import { StudentPortalPage } from "./pages/StudentPortalPage";

const THEME_KEY = "yogaos.theme";
const DEMO_STUDIO_SLUG = "tihiy-sad-demo";

function lastStudioKey(userId: string) {
  return `yogaos.studio.${userId}`;
}

function getRecoveryToken() {
  const prefix = "#reset-password?";
  return window.location.hash.startsWith(prefix)
    ? new URLSearchParams(window.location.hash.slice(prefix.length)).get("token")
    : null;
}

export function App() {
  const [booting, setBooting] = useState(true);
  const [user, setUser] = useState<User | null>(null);
  const [memberships, setMemberships] = useState<Membership[]>([]);
  const [activeOrgId, setActiveOrgId] = useState<string | null>(null);
  const [managingStudios, setManagingStudios] = useState(false);
  const [resetToken, setResetToken] = useState(getRecoveryToken);
  const [accountError, setAccountError] = useState("");
  const [switchingRole, setSwitchingRole] = useState(false);

  const [section, setSection] = useState<AppSection>("today");
  const [dark, setDark] = useState<boolean>(() => {
    try {
      return localStorage.getItem(THEME_KEY) === "dark";
    } catch {
      return false;
    }
  });

  // Cross-page deep links
  const [scheduleTarget, setScheduleTarget] = useState<string | null>(null);
  const [assistantInitialTab, setAssistantInitialTab] = useState<"tutor" | "group" | "max" | undefined>(undefined);
  const [assistantScheduleId, setAssistantScheduleId] = useState<string | null>(null);
  const [libraryTarget, setLibraryTarget] = useState<{ sourceId: string; chunkId?: string } | null>(null);
  const [scopedTeacher, setScopedTeacher] = useState<{ id: string; name: string } | null>(null);
  const [settingsInitialTab, setSettingsInitialTab] = useState<"business" | "payments" | "trainers" | "maxbot" | "llm" | "rag" | undefined>(undefined);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
    try {
      localStorage.setItem(THEME_KEY, dark ? "dark" : "light");
    } catch {
      // ignore storage errors
    }
  }, [dark]);

  const resetSession = useCallback(() => {
    setTeacherScope(null);
    setScopedTeacher(null);
    setUser(null);
    setMemberships([]);
    setActiveOrgId(null);
    setManagingStudios(false);
    setSection("today");
  }, []);

  useEffect(() => {
    setOnExpired(() => {
      resetSession();
    });
  }, [resetSession]);

  const loadAccount = useCallback(async (preferredOrgId?: string) => {
    if (!isSignedIn()) {
      setBooting(false);
      return;
    }
    setBooting(true);
    try {
      const [me, orgs] = await Promise.all([
        apiRequest<User>("/me"),
        apiRequest<Membership[]>("/me/organizations"),
      ]);
      setUser(me);
      setMemberships(orgs);

      const requestedStudio = new URLSearchParams(window.location.search).get("studio");
      let chosen = preferredOrgId || orgs.find((entry) => entry.slug === requestedStudio)?.organization_id || null;
      if (!chosen) {
        try {
          chosen = localStorage.getItem(lastStudioKey(me.id));
        } catch {
          chosen = null;
        }
      }
      if (chosen && orgs.some((o) => o.organization_id === chosen)) {
        setActiveOrgId(chosen);
      } else if (orgs.length > 0) {
        const demo = orgs.find((entry) => entry.slug === DEMO_STUDIO_SLUG);
        setActiveOrgId((demo || orgs[0]).organization_id);
      } else {
        setActiveOrgId(null);
      }
      setManagingStudios(false);
    } catch {
      clearTokens();
      resetSession();
    } finally {
      setBooting(false);
    }
  }, [resetSession]);

  useEffect(() => {
    const syncRecovery = () => setResetToken(getRecoveryToken());
    window.addEventListener("hashchange", syncRecovery);
    return () => window.removeEventListener("hashchange", syncRecovery);
  }, []);

  useEffect(() => {
    if (resetToken) {
      setBooting(false);
      return;
    }
    async function signInFromBrowser() {
      try {
        if (!isSignedIn()) await restoreBrowserSession();
      } catch (err) {
        setAccountError(err instanceof Error ? err.message : "Не удалось восстановить сеанс.");
      }
      await loadAccount();
    }
    void signInFromBrowser();
  }, [loadAccount, resetToken]);

  const activeStudio = memberships.find((m) => m.organization_id === activeOrgId) || null;

  const handleSelectStudio = useCallback(
    (orgId: string) => {
      setTeacherScope(null);
      setScopedTeacher(null);
      setActiveOrgId(orgId);
      setManagingStudios(false);
      setSection("today");
      const url = new URL(window.location.href);
      if (url.searchParams.has("studio")) {
        url.searchParams.delete("studio");
        window.history.replaceState(null, "", url);
      }
      if (user) {
        try {
          localStorage.setItem(lastStudioKey(user.id), orgId);
        } catch {
          // ignore
        }
      }
    },
    [user],
  );

  const handleEnterTeacherScope = useCallback((teacher: { id: string; name: string }) => {
    setTeacherScope(teacher.id);
    setScopedTeacher(teacher);
    setScheduleTarget(null);
    setSection("today");
  }, []);

  const handleExitTeacherScope = useCallback(() => {
    setTeacherScope(null);
    setScopedTeacher(null);
    setSettingsInitialTab("trainers");
    setSection("settings");
  }, []);

  const closeRecovery = useCallback(() => {
    if (getRecoveryToken()) window.history.replaceState(null, "", window.location.pathname + window.location.search);
    setResetToken(null);
  }, []);

  const handleLogout = useCallback(async () => {
    setAccountError("");
    setBooting(true);
    try {
      await logoutApi();
      resetSession();
    } catch (err) {
      setAccountError(err instanceof Error ? err.message : "Не удалось завершить сеанс.");
    } finally {
      setBooting(false);
    }
  }, [resetSession]);

  async function handleDemoRole(role: Role) {
    setAccountError("");
    setSwitchingRole(true);
    try {
      await switchDemoRole(role);
      resetSession();
      setScheduleTarget(null);
      setLibraryTarget(null);
      await loadAccount();
    } catch (err) {
      setAccountError(err instanceof Error ? err.message : "Не удалось переключить роль.");
    } finally {
      setSwitchingRole(false);
    }
  }

  async function rememberSignIn() {
    setAccountError("");
    setSwitchingRole(true);
    try {
      await rememberCurrentSession();
    } catch (err) {
      setAccountError(err instanceof Error ? err.message : "Не удалось запомнить вход.");
    } finally {
      setSwitchingRole(false);
    }
  }

  const handleNavigate = useCallback(
    (next: AppSection) => {
      if (next === "settings" && (!isAdminRole(activeStudio?.role) || scopedTeacher)) return;
      if (next === "settings") setSettingsInitialTab(undefined);
      setSection(next);
    },
    [activeStudio?.role, scopedTeacher],
  );

  if (booting) {
    return (
      <div className="min-h-screen bg-canvas text-ink-muted flex flex-col items-center justify-center gap-3">
        <Loader2 className="h-5 w-5 animate-spin text-accent-ink" />
        <p className="text-sm">Загружаем YogaOS…</p>
      </div>
    );
  }

  if (!user || resetToken) {
    return <LoginPage
      onAuthenticated={() => { setAccountError(""); void loadAccount(); }}
      resetToken={resetToken}
      onCloseRecovery={closeRecovery}
      onPasswordReset={() => {
        void handleLogout().then(closeRecovery);
      }}
    />;
  }

  if (!activeStudio || managingStudios) {
    return (
      <StudioEntryPage
        memberships={memberships}
        onSelect={handleSelectStudio}
        onCreated={(org) => void loadAccount(org.id)}
        onJoined={async (orgId) => {
          await loadAccount(orgId);
        }}
        onLogout={handleLogout}
        onBack={activeStudio ? () => setManagingStudios(false) : undefined}
      />
    );
  }

  const demo = getDemoSession();
  const demoStudio = memberships.find((entry) => entry.slug === DEMO_STUDIO_SLUG);
  const accountActions = (
    <>
      {accountError ? <span role="alert" className="text-xs text-red-700 dark:text-red-400">{accountError}</span> : null}
      {demoStudio && demoStudio.organization_id !== activeStudio.organization_id ? (
        <Button
          size="sm"
          onClick={() => handleSelectStudio(demoStudio.organization_id)}
          aria-label="Открыть демо-студию"
          title={demoStudio.name}
        >
          Демо-данные
        </Button>
      ) : null}
      {!demo ? <Button size="sm" loading={switchingRole} onClick={() => void rememberSignIn()}>Запомнить вход</Button> : null}
      {demo && demo.demo_roles.length > 1 ? (
        <label className="flex items-center gap-2 text-xs text-ink-muted">
          <span className="hidden sm:inline">Демо-роль</span>
          <select
            aria-label="Демо-роль"
            className="h-9 rounded-lg border border-line bg-surface px-2 text-xs font-medium text-ink"
            value={demo.demo_role || "admin"}
            disabled={switchingRole}
            onChange={(e) => void handleDemoRole(e.target.value as Role)}
          >
            {demo.demo_roles.map((role) => <option value={role} key={role}>{ROLE_LABELS[role]}</option>)}
          </select>
        </label>
      ) : null}
    </>
  );

  if (activeStudio.role === "student") {
    return (
      <StudentPortalPage
        user={user}
        studio={activeStudio}
        memberships={memberships}
        dark={dark}
        topBarAction={accountActions}
        onToggleTheme={() => setDark((d) => !d)}
        onSwitchStudio={handleSelectStudio}
        onManageStudios={() => setManagingStudios(true)}
        onLogout={handleLogout}
      />
    );
  }

  return (
    <AppShell
      user={user}
      studio={activeStudio}
      memberships={memberships}
      section={section}
      dark={dark}
      topBarAction={accountActions}
      scopedTeacher={scopedTeacher}
      onExitTeacherScope={handleExitTeacherScope}
      onToggleTheme={() => setDark((d) => !d)}
      onNavigate={handleNavigate}
      onSwitchStudio={handleSelectStudio}
      onManageStudios={() => setManagingStudios(true)}
      onLogout={handleLogout}
    >
      <div key={`${activeStudio.organization_id}:${scopedTeacher?.id || "studio"}`}>
        {section === "today" ? (
          <TodayPage
            user={user}
            studio={activeStudio}
            onNavigate={handleNavigate}
            onOpenSchedule={(id) => {
              setScheduleTarget(id);
              setSection("schedule");
            }}
          />
        ) : null}

        {section === "schedule" ? (
          <SchedulePage
            studio={activeStudio}
            initialScheduleId={scheduleTarget}
            onClearInitialSchedule={() => setScheduleTarget(null)}
            onOpenGroupWork={(scheduleId) => {
              setAssistantInitialTab("group");
              setAssistantScheduleId(scheduleId);
              setSection("assistant");
            }}
          />
        ) : null}

        {section === "students" ? <StudentsPage studio={activeStudio} /> : null}

        {section === "classes" ? <ClassesPage studio={activeStudio} /> : null}

        {section === "library" ? (
          <LibraryPage
            studio={activeStudio}
            initialTarget={libraryTarget}
            onClearInitialTarget={() => setLibraryTarget(null)}
          />
        ) : null}

        {section === "assistant" ? (
          <AssistantPage
            studio={activeStudio}
            initialTab={assistantInitialTab}
            initialScheduleId={assistantScheduleId}
            onClearInitial={() => {
              setAssistantInitialTab(undefined);
              setAssistantScheduleId(null);
            }}
            onOpenCitation={(sourceId, chunkId) => {
              setLibraryTarget({ sourceId, chunkId });
              setSection("library");
            }}
          />
        ) : null}

        {section === "settings" && isAdminRole(activeStudio.role) && !scopedTeacher ? (
          <StudioSettingsPage
            studio={activeStudio}
            user={user}
            initialTab={settingsInitialTab}
            onOpenTeacherStream={handleEnterTeacherScope}
            onOwnPasswordChanged={handleLogout}
          />
        ) : null}
      </div>
    </AppShell>
  );
}

export default App;
