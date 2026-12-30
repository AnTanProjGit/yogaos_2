import React, { useCallback, useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { apiRequest, clearTokens, isSignedIn, logoutApi, setOnExpired, setTeacherScope } from "./lib/api";
import { isAdminRole } from "./lib/format";
import type { AppSection, Membership, User } from "./types";
import { AppShell } from "./components/AppShell";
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

function lastStudioKey(userId: string) {
  return `yogaos.studio.${userId}`;
}

export function App() {
  const [booting, setBooting] = useState(true);
  const [user, setUser] = useState<User | null>(null);
  const [memberships, setMemberships] = useState<Membership[]>([]);
  const [activeOrgId, setActiveOrgId] = useState<string | null>(null);
  const [managingStudios, setManagingStudios] = useState(false);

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
  const [studentTarget, setStudentTarget] = useState<string | null>(null);
  const [assistantInitialTab, setAssistantInitialTab] = useState<"tutor" | "group" | "max" | undefined>(undefined);
  const [assistantScheduleId, setAssistantScheduleId] = useState<string | null>(null);
  const [libraryTarget, setLibraryTarget] = useState<{ sourceId: string; chunkId?: string } | null>(null);
  const [scopedTeacher, setScopedTeacher] = useState<{ id: string; name: string } | null>(null);
  const [settingsInitialTab, setSettingsInitialTab] = useState<"business" | "payments" | "trainers" | "maxbot" | "llm" | "rag" | "team" | undefined>(undefined);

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

      let chosen: string | null = preferredOrgId || null;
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
        setActiveOrgId(orgs[0].organization_id);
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
    void loadAccount();
  }, [loadAccount]);

  const activeStudio = memberships.find((m) => m.organization_id === activeOrgId) || null;

  const handleSelectStudio = useCallback(
    (orgId: string) => {
      setTeacherScope(null);
      setScopedTeacher(null);
      setActiveOrgId(orgId);
      setManagingStudios(false);
      setSection("today");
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
    setStudentTarget(null);
    setSection("today");
  }, []);

  const handleExitTeacherScope = useCallback(() => {
    setTeacherScope(null);
    setScopedTeacher(null);
    setSettingsInitialTab("trainers");
    setSection("settings");
  }, []);

  const handleLogout = useCallback(() => {
    logoutApi();
    resetSession();
  }, [resetSession]);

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

  if (!user) {
    return <LoginPage onAuthenticated={() => void loadAccount()} />;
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

  if (activeStudio.role === "student") {
    return (
      <StudentPortalPage
        user={user}
        studio={activeStudio}
        memberships={memberships}
        dark={dark}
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
      scopedTeacher={scopedTeacher}
      onExitTeacherScope={handleExitTeacherScope}
      onToggleTheme={() => setDark((d) => !d)}
      onNavigate={handleNavigate}
      onSwitchStudio={handleSelectStudio}
      onManageStudios={() => setManagingStudios(true)}
      onLogout={handleLogout}
    >
      <div key={scopedTeacher?.id || "studio"}>
        {section === "today" ? (
          <TodayPage
            user={user}
            studio={activeStudio}
            onNavigate={handleNavigate}
            onOpenSchedule={(id) => {
              setScheduleTarget(id);
              setSection("schedule");
            }}
            onOpenStudent={(id) => {
              setStudentTarget(id);
              setSection("students");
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

        {section === "students" ? (
          <StudentsPage
            studio={activeStudio}
            initialStudentId={studentTarget}
            onClearInitialStudent={() => setStudentTarget(null)}
          />
        ) : null}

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
          />
        ) : null}
      </div>
    </AppShell>
  );
}

export default App;
