import React, { useState } from "react";
import { ArrowRight, ChevronRight, LogOut, Plus } from "lucide-react";
import authBackdrop from "../assets/images/yoga_auth_backdrop_1798465996420.jpg";
import { apiRequest, authenticate, authenticateWithFirebase } from "../lib/api";
import { signInWithGoogle } from "../lib/firebase";
import { formatInitials, ROLE_LABELS } from "../lib/format";
import type { Membership } from "../types";
import { Button, ErrorBanner, Field, Input, SegmentedTabs } from "../components/ui";
import { PasswordRecoveryModal } from "../components/PasswordRecoveryModal";

const LAST_EMAIL_KEY = "yogaos.last-login-email";

function lastLoginEmail() {
  try {
    return localStorage.getItem(LAST_EMAIL_KEY) || "";
  } catch {
    return "";
  }
}

function BrandMark({ light = false }: { light?: boolean }) {
  return (
    <span className={`inline-flex items-center gap-2.5 whitespace-nowrap shrink-0 ${light ? "text-white" : "text-ink"}`}>
      <span
        className={`grid h-8 w-8 place-items-center rounded-lg ${
          light ? "bg-white/15 backdrop-blur-sm border border-white/25" : "bg-accent text-white"
        }`}
      >
        <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round">
          <path d="M12 4.5c3.2 4.4 5 7.4 5 10a5 5 0 0 1-10 0c0-2.6 1.8-5.6 5-10Z" />
          <path d="M12 9.5v9.5" strokeLinecap="round" opacity="0.65" />
        </svg>
      </span>
      <span className="font-serif text-2xl font-semibold tracking-tight leading-none">YogaOS</span>
    </span>
  );
}

function AuthAside() {
  return (
    <aside className="relative hidden lg:flex flex-col justify-between overflow-hidden rounded-2xl bg-[#1a2e25] p-10 text-white">
      <img
        src={authBackdrop}
        alt="Светлый зал студии йоги"
        referrerPolicy="no-referrer"
        className="absolute inset-0 h-full w-full object-cover"
      />
      <div className="absolute inset-0 bg-gradient-to-t from-[#0f1d17]/90 via-[#12241c]/40 to-[#0f1d17]/55" />
      <div className="relative z-10">
        <BrandMark light />
      </div>
      <div className="relative z-10 max-w-md space-y-4">
        <p className="font-serif text-[clamp(2.25rem,3.6vw,3.5rem)] leading-[1.06] font-medium tracking-tight text-balance">
          Спокойное пространство для практики и студии
        </p>
        <p className="text-sm leading-relaxed text-white/80">
          Расписание и посещаемость, карточки учеников с проверкой ограничений, конструктор занятий, атлас асан и база знаний в одном кабинете.
        </p>
      </div>
    </aside>
  );
}

export function LoginPage({
  onAuthenticated, resetToken, onCloseRecovery, onPasswordReset,
}: {
  onAuthenticated: () => void;
  resetToken: string | null;
  onCloseRecovery: () => void;
  onPasswordReset: () => void;
}) {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState(lastLoginEmail);
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [remember, setRemember] = useState(true);
  const [forgotOpen, setForgotOpen] = useState(false);

  async function submitCredentials(
    authMode: "login" | "register",
    credentials: Record<string, string | boolean>,
  ) {
    setError("");
    setBusy(true);
    try {
      await authenticate(authMode, credentials);
      try {
        if (credentials.remember_me && typeof credentials.email === "string") {
          localStorage.setItem(LAST_EMAIL_KEY, credentials.email);
        } else {
          localStorage.removeItem(LAST_EMAIL_KEY);
        }
      } catch {
        // The server can remember the session even if browser storage is disabled.
      }
      onAuthenticated();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось войти.");
    } finally {
      setBusy(false);
    }
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const credentials: Record<string, string | boolean> = { email: email.trim(), password };
    if (mode === "register") credentials.full_name = fullName.trim();
    else credentials.remember_me = remember;
    void submitCredentials(mode, credentials);
  }

  function signInToDemo(demoEmail: string) {
    setEmail(demoEmail);
    setPassword("");
    void submitCredentials("login", { email: demoEmail, password: "yogaos123" });
  }

  async function handleGoogleSignIn() {
    setError("");
    setBusy(true);
    try {
      const cred = await signInWithGoogle();
      const idToken = await cred.user.getIdToken();
      await authenticateWithFirebase(idToken, remember && mode === "login");
      onAuthenticated();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось войти через Google.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="min-h-screen bg-canvas p-4 lg:p-6 grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-6">
      <AuthAside />
      <section className="flex items-center justify-center px-2 py-8 lg:px-10">
        <div className="w-full max-w-[400px] space-y-7">
          <div className="lg:hidden">
            <BrandMark />
          </div>

          <div className="space-y-2">
            <h1 className="font-serif text-[2.4rem] leading-[1.08] font-medium tracking-tight text-ink">
              {mode === "login" ? "Вход в кабинет" : "Создайте аккаунт"}
            </h1>
            <p className="text-sm text-ink-muted">
              {mode === "login"
                ? "Введите данные вашего аккаунта, чтобы открыть рабочее пространство студии."
                : "После регистрации вы сможете создать свою студию или принять приглашение."}
            </p>
          </div>

          <SegmentedTabs
            value={mode}
            onChange={(next) => {
              setMode(next);
              setError("");
            }}
            ariaLabel="Режим входа"
            options={[
              { value: "login", label: "Вход" },
              { value: "register", label: "Регистрация" },
            ]}
          />

          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === "register" ? (
              <Field label="Имя и фамилия">
                <Input
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  required
                  minLength={2}
                  placeholder="Анна Петрова"
                  autoComplete="name"
                />
              </Field>
            ) : null}

            <Field label="Электронная почта">
              <Input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                placeholder="name@example.com"
                autoComplete="email"
              />
            </Field>

            {mode === "login" ? (
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <label className="flex items-center gap-2 text-ink-muted">
                  <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} className="accent-[#1f4a3a]" />
                  Запомнить вход
                </label>
                <button type="button" className="font-medium text-accent-ink hover:underline" onClick={() => setForgotOpen(true)}>
                  Забыли пароль?
                </button>
              </div>
            ) : null}

            <Field label="Пароль" hint={mode === "register" ? "Не менее 8 символов" : undefined}>
              <Input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                minLength={mode === "register" ? 8 : 1}
                placeholder="••••••••"
                autoComplete={mode === "login" ? "current-password" : "new-password"}
              />
            </Field>

            {error ? <ErrorBanner message={error} /> : null}

            <Button type="submit" variant="primary" loading={busy} className="w-full h-11">
              {mode === "login" ? "Войти" : "Создать аккаунт"}
              <ArrowRight className="h-4 w-4" />
            </Button>

            <Button
              type="button"
              variant="secondary"
              disabled={busy}
              onClick={() => void handleGoogleSignIn()}
              className="w-full h-10"
            >
              Войти через Google
            </Button>
          </form>

          {mode === "login" ? (
            <div className="border-t border-line pt-5 space-y-2.5">
              <p className="text-xs text-ink-subtle">Быстрый вход в студию «Тихий сад · Демо»</p>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="secondary" disabled={busy} onClick={() => signInToDemo("anna@yogaos.ru")}>
                  Владелец
                </Button>
                <Button size="sm" variant="secondary" disabled={busy} onClick={() => signInToDemo("elena@yogaos.ru")}>
                  Преподаватель
                </Button>
                <Button size="sm" variant="secondary" disabled={busy} onClick={() => signInToDemo("maria@example.com")}>
                  Ученик
                </Button>
              </div>
            </div>
          ) : null}
          {forgotOpen || resetToken ? (
            <PasswordRecoveryModal
              key={resetToken || "forgot"}
              token={resetToken}
              email={email}
              onClose={() => {
                setForgotOpen(false);
                onCloseRecovery();
              }}
              onReset={onPasswordReset}
            />
          ) : null}
        </div>
      </section>
    </main>
  );
}

export function StudioEntryPage({
  memberships,
  onSelect,
  onCreated,
  onJoined,
  onLogout,
  onBack,
}: {
  memberships: Membership[];
  onSelect: (orgId: string) => void;
  onCreated: (org: { id: string; name: string; slug: string }) => void;
  onJoined: (orgId: string) => Promise<void>;
  onLogout: () => void;
  onBack?: () => void;
}) {
  const [creating, setCreating] = useState(memberships.length === 0);
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [inviteError, setInviteError] = useState("");
  const [busy, setBusy] = useState(false);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      const org = await apiRequest<{ id: string; name: string; slug: string }>("/organizations", {
        method: "POST",
        body: { name: name.trim(), slug: slug.trim().toLowerCase() },
      });
      onCreated(org);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось создать студию.");
    } finally {
      setBusy(false);
    }
  }

  async function handleAccept(e: React.FormEvent) {
    e.preventDefault();
    setInviteError("");
    setBusy(true);
    try {
      const joined = await apiRequest<Membership>("/studio/invitations/accept", {
        method: "POST",
        body: { code: code.trim() },
      });
      await onJoined(joined.organization_id);
    } catch (err) {
      setInviteError(err instanceof Error ? err.message : "Код недействителен.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="min-h-screen bg-canvas p-4 lg:p-6 grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-6">
      <AuthAside />
      <section className="flex items-center justify-center px-2 py-8 lg:px-10">
        <div className="w-full max-w-[420px] space-y-6">
          <div className="flex items-center justify-between">
            <div className="lg:hidden">
              <BrandMark />
            </div>
            <div className="flex items-center gap-2 ml-auto">
              {onBack ? (
                <Button variant="ghost" size="sm" onClick={onBack}>
                  Назад
                </Button>
              ) : null}
              <Button variant="ghost" size="sm" onClick={onLogout}>
                <LogOut className="h-4 w-4" />
                Выйти
              </Button>
            </div>
          </div>

          <div className="space-y-2">
            <h1 className="font-serif text-[2.25rem] leading-[1.1] font-medium tracking-tight text-ink">
              {creating ? "Новая студия" : "Выберите студию"}
            </h1>
            <p className="text-sm text-ink-muted">
              {creating
                ? "Укажите название студии и короткий адрес латиницей."
                : "Откройте одно из доступных рабочих пространств или создайте новое."}
            </p>
          </div>

          {creating ? (
            <form onSubmit={handleCreate} className="space-y-4">
              <Field label="Название студии">
                <Input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                  minLength={2}
                  placeholder="Тихий сад"
                />
              </Field>
              <Field label="Короткий адрес" hint="Строчные латинские буквы, цифры и дефис">
                <Input
                  value={slug}
                  onChange={(e) => setSlug(e.target.value)}
                  required
                  minLength={2}
                  pattern="[a-z0-9]+(?:-[a-z0-9]+)*"
                  placeholder="tihiy-sad"
                />
              </Field>
              {error ? <ErrorBanner message={error} /> : null}
              <div className="flex items-center gap-2">
                <Button type="submit" variant="primary" loading={busy}>
                  Создать студию
                </Button>
                {memberships.length > 0 ? (
                  <Button variant="secondary" onClick={() => setCreating(false)}>
                    К списку
                  </Button>
                ) : null}
              </div>
            </form>
          ) : (
            <div className="space-y-3">
              <div className="divide-y divide-line rounded-xl border border-line bg-surface">
                {memberships.map((m) => (
                  <button
                    key={m.organization_id}
                    type="button"
                    onClick={() => onSelect(m.organization_id)}
                    className="flex w-full items-center gap-3 px-4 py-3.5 text-left hover:bg-surface-subtle cursor-pointer first:rounded-t-xl last:rounded-b-xl"
                  >
                    <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-accent-soft text-xs font-semibold text-accent-ink">
                      {formatInitials(m.name)}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-ink">{m.name}</span>
                      <span className="block text-xs text-ink-subtle">{ROLE_LABELS[m.role]}</span>
                    </span>
                    <ChevronRight className="h-4 w-4 shrink-0 text-ink-subtle" />
                  </button>
                ))}
              </div>
              <Button variant="secondary" onClick={() => setCreating(true)}>
                <Plus className="h-4 w-4" />
                Создать ещё одну студию
              </Button>
            </div>
          )}

          <form onSubmit={handleAccept} className="border-t border-line pt-5 space-y-3">
            <Field label="Присоединиться по коду приглашения">
              <Input
                value={code}
                onChange={(e) => setCode(e.target.value)}
                required
                minLength={43}
                maxLength={43}
                placeholder="Вставьте 43-значный код"
                className="font-mono text-xs"
              />
            </Field>
            {inviteError ? <ErrorBanner message={inviteError} /> : null}
            <Button type="submit" variant="secondary" size="sm" loading={busy}>
              Принять приглашение
            </Button>
          </form>
        </div>
      </section>
    </main>
  );
}
