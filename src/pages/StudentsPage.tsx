import React, { useEffect, useState } from "react";
import {
  Check,
  Copy,
  Download,
  Plus,
  Search,
  ShieldCheck,
  Upload,
  X,
} from "lucide-react";
import { apiRequest, downloadBlob } from "../lib/api";
import {
  AUDIT_LABELS,
  formatDate,
  formatDateTime,
  formatInitials,
  INTENSITY_LABELS,
  isAdminRole,
  REVIEW_LABELS,
} from "../lib/format";
import type {
  ClassAssignment,
  ClassAssignmentSummary,
  HealthAuditEntry,
  HealthCheckResult,
  HealthStudioRead,
  Intensity,
  Membership,
  ReviewLevel,
  Student,
} from "../types";
import {
  Button,
  EmptyState,
  ErrorBanner,
  Field,
  Input,
  Modal,
  SegmentedTabs,
  Select,
  SkeletonRows,
  Textarea,
} from "../components/ui";

export function StudentsPage({
  studio,
  initialStudentId,
  onClearInitialStudent,
}: {
  studio: Membership;
  initialStudentId?: string | null;
  onClearInitialStudent?: () => void;
}) {
  const isAdmin = isAdminRole(studio.role);
  const [students, setStudents] = useState<Student[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<"all" | "active" | "archived">("all");

  const [selectedId, setSelectedId] = useState<string | null>(initialStudentId || null);
  const [tab, setTab] = useState<"profile" | "health" | "plans" | "invite">("profile");

  // Profile edit
  const [editName, setEditName] = useState("");
  const [editEmail, setEditEmail] = useState("");
  const [editPhone, setEditPhone] = useState("");
  const [editNotes, setEditNotes] = useState("");
  const [profileMsg, setProfileMsg] = useState("");
  const [profileErr, setProfileErr] = useState("");
  const [savingProfile, setSavingProfile] = useState(false);

  // Create student modal
  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState("");
  const [newEmail, setNewEmail] = useState("");
  const [newPhone, setNewPhone] = useState("");
  const [newNotes, setNewNotes] = useState("");
  const [createErr, setCreateErr] = useState("");

  // Health tab
  const [health, setHealth] = useState<HealthStudioRead | null>(null);
  const [healthErr, setHealthErr] = useState("");
  const [conditionsText, setConditionsText] = useState("");
  const [reviewLevel, setReviewLevel] = useState<ReviewLevel>("pending");
  const [maxIntensity, setMaxIntensity] = useState<Intensity>("low");
  const [blockedTags, setBlockedTags] = useState<string[]>([]);
  const [consent, setConsent] = useState(false);
  const [healthSaved, setHealthSaved] = useState("");
  const [checkResults, setCheckResults] = useState<HealthCheckResult[] | null>(null);
  const [auditEntries, setAuditEntries] = useState<HealthAuditEntry[]>([]);

  // Assignments tab
  const [assignments, setAssignments] = useState<ClassAssignmentSummary[]>([]);
  const [openAssignment, setOpenAssignment] = useState<ClassAssignment | null>(null);

  // Invite tab
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteResult, setInviteResult] = useState<{ code: string; expires_at: string } | null>(null);
  const [inviteErr, setInviteErr] = useState("");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (initialStudentId) {
      setSelectedId(initialStudentId);
      setTab("profile");
      onClearInitialStudent?.();
    }
  }, [initialStudentId]);

  async function loadStudents() {
    setLoading(true);
    setError("");
    try {
      const list = await apiRequest<Student[]>("/students", {
        orgId: studio.organization_id,
        query: { limit: 100 },
      });
      setStudents(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось загрузить учеников.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadStudents();
  }, [studio.organization_id]);

  const selected = students.find((s) => s.id === selectedId) || null;

  useEffect(() => {
    if (!selected) return;
    setEditName(selected.full_name);
    setEditEmail(selected.email || "");
    setEditPhone(selected.phone || "");
    setEditNotes(selected.notes || "");
    setInviteEmail(selected.email || "");
    setInviteResult(null);
    setInviteErr("");
    setProfileMsg("");
    setProfileErr("");
    setHealthSaved("");
    setHealthErr("");
    setCheckResults(null);
    setOpenAssignment(null);
  }, [selected?.id]);

  async function loadHealth(id: string) {
    setHealthErr("");
    try {
      const data = await apiRequest<HealthStudioRead>(`/students/${id}/health`, { orgId: studio.organization_id });
      setHealth(data);
      setConditionsText(data.profile?.conditions.join("\n") || "");
      setReviewLevel(data.profile?.review_level || "pending");
      setMaxIntensity(data.profile?.max_intensity || "low");
      setBlockedTags(data.profile?.blocked_tags || []);
      setConsent(Boolean(data.profile));
      if (isAdmin) {
        const audit = await apiRequest<HealthAuditEntry[]>(`/students/${id}/health/audit`, {
          orgId: studio.organization_id,
        }).catch(() => []);
        setAuditEntries(audit);
      }
    } catch (err) {
      setHealth(null);
      setHealthErr(err instanceof Error ? err.message : "Не удалось загрузить профиль здоровья.");
    }
  }

  async function loadAssignments(id: string) {
    try {
      const res = await apiRequest<{ items: ClassAssignmentSummary[] }>(`/students/${id}/class-assignments`, {
        orgId: studio.organization_id,
      });
      setAssignments(res.items);
    } catch {
      setAssignments([]);
    }
  }

  useEffect(() => {
    if (!selected) return;
    if (tab === "health") void loadHealth(selected.id);
    if (tab === "plans") void loadAssignments(selected.id);
  }, [selected?.id, tab]);

  async function handleCreateStudent(e: React.FormEvent) {
    e.preventDefault();
    setCreateErr("");
    try {
      const created = await apiRequest<Student>("/students", {
        method: "POST",
        orgId: studio.organization_id,
        body: {
          full_name: newName.trim(),
          email: newEmail.trim() || null,
          phone: newPhone.trim() || null,
          notes: newNotes.trim() || null,
        },
      });
      setCreateOpen(false);
      setNewName("");
      setNewEmail("");
      setNewPhone("");
      setNewNotes("");
      await loadStudents();
      setSelectedId(created.id);
      setTab("profile");
    } catch (err) {
      setCreateErr(err instanceof Error ? err.message : "Не удалось создать карточку.");
    }
  }

  async function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    if (!selected) return;
    setSavingProfile(true);
    setProfileMsg("");
    setProfileErr("");
    try {
      const updated = await apiRequest<Student>(`/students/${selected.id}`, {
        method: "PATCH",
        orgId: studio.organization_id,
        body: {
          full_name: editName.trim(),
          email: editEmail.trim() || null,
          phone: editPhone.trim() || null,
          notes: editNotes.trim() || null,
        },
      });
      setStudents((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
      setProfileMsg("Сохранено");
    } catch (err) {
      setProfileErr(err instanceof Error ? err.message : "Не удалось сохранить.");
    } finally {
      setSavingProfile(false);
    }
  }

  async function handleToggleArchive() {
    if (!selected) return;
    try {
      const updated = await apiRequest<Student>(`/students/${selected.id}`, {
        method: "PATCH",
        orgId: studio.organization_id,
        body: { is_active: !selected.is_active },
      });
      setStudents((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
    } catch (err) {
      setProfileErr(err instanceof Error ? err.message : "Ошибка изменения статуса.");
    }
  }

  async function handleAnonymize() {
    if (!selected) return;
    try {
      const updated = await apiRequest<Student>(`/students/${selected.id}/anonymize`, {
        method: "POST",
        orgId: studio.organization_id,
      });
      setStudents((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
      setProfileMsg("Карточка обезличена");
    } catch (err) {
      setProfileErr(err instanceof Error ? err.message : "Не удалось обезличить карточку.");
    }
  }

  async function handleSaveHealth(e: React.FormEvent) {
    e.preventDefault();
    if (!selected || !consent) {
      setHealthErr("Необходимо подтвердить согласие ученика.");
      return;
    }
    setHealthErr("");
    setHealthSaved("");
    try {
      const conditions = conditionsText
        .split("\n")
        .map((s) => s.trim())
        .filter(Boolean);
      await apiRequest(`/students/${selected.id}/health`, {
        method: "PUT",
        orgId: studio.organization_id,
        body: {
          version: health?.profile?.version || null,
          consent: true,
          conditions,
          review_level: reviewLevel,
          max_intensity: maxIntensity,
          blocked_tags: blockedTags,
        },
      });
      await loadHealth(selected.id);
      setHealthSaved("Профиль обновлён");
    } catch (err) {
      setHealthErr(err instanceof Error ? err.message : "Не удалось сохранить профиль.");
    }
  }

  async function handleImportConditions(file: File | null) {
    if (!file) return;
    try {
      const text = await file.text();
      if (file.name.endsWith(".json")) {
        const parsed = JSON.parse(text) as { conditions?: string[] };
        if (Array.isArray(parsed.conditions)) {
          setConditionsText(parsed.conditions.join("\n"));
          return;
        }
      }
      setConditionsText(text);
    } catch {
      setHealthErr("Не удалось прочитать файл UTF-8 (.txt или .json).");
    }
  }

  async function handleRunHealthCheck() {
    if (!selected || !health?.exercises.length) return;
    setHealthErr("");
    try {
      const results = await apiRequest<HealthCheckResult[]>(`/students/${selected.id}/health/check`, {
        method: "POST",
        orgId: studio.organization_id,
        body: { exercise_ids: health.exercises.map((e) => e.id) },
      });
      setCheckResults(results);
    } catch (err) {
      setHealthErr(err instanceof Error ? err.message : "Не удалось выполнить проверку.");
    }
  }

  async function handleWithdrawConsent() {
    if (!selected || !health?.profile) return;
    try {
      await apiRequest(`/students/${selected.id}/health`, {
        method: "DELETE",
        orgId: studio.organization_id,
        query: { version: health.profile.version },
      });
      await loadHealth(selected.id);
      setCheckResults(null);
      setHealthSaved("Согласие отозвано, сведения удалены.");
    } catch (err) {
      setHealthErr(err instanceof Error ? err.message : "Не удалось отозвать согласие.");
    }
  }

  async function handleCreateInvite(e: React.FormEvent) {
    e.preventDefault();
    if (!selected) return;
    setInviteErr("");
    setCopied(false);
    try {
      const res = await apiRequest<{ code: string; expires_at: string }>("/studio/invitations", {
        method: "POST",
        orgId: studio.organization_id,
        body: { email: inviteEmail.trim(), role: "student", student_id: selected.id },
      });
      setInviteResult(res);
    } catch (err) {
      setInviteErr(err instanceof Error ? err.message : "Не удалось создать приглашение.");
    }
  }

  async function handleExportAssignment(assignmentId: string) {
    if (!selected) return;
    const blob = await apiRequest<Blob>(`/students/${selected.id}/class-assignments/${assignmentId}/export`, {
      orgId: studio.organization_id,
      output: "blob",
    });
    downloadBlob(blob, `plan-${assignmentId.slice(0, 8)}.txt`);
  }

  const allTags = Array.from(
    new Set((health?.exercises || []).flatMap((ex) => ex.tags || [])),
  ).sort();

  const filtered = students.filter((s) => {
    if (filter === "active" && !s.is_active) return false;
    if (filter === "archived" && s.is_active) return false;
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return [s.full_name, s.email || "", s.phone || ""].some((v) => v.toLowerCase().includes(q));
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-serif text-3xl font-medium tracking-tight text-ink">Ученики</h1>
          <p className="text-sm text-ink-muted">
            {isAdmin
              ? "CRM, профили здоровья, согласия и назначенные планы"
              : "Обезличенный список кодов учеников для преподавателя"}
          </p>
        </div>
        {isAdmin ? (
          <Button variant="primary" size="sm" onClick={() => setCreateOpen(true)}>
            <Plus className="h-4 w-4" />
            Добавить ученика
          </Button>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative w-full sm:w-80">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-subtle" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Поиск по имени, email или телефону"
            className="pl-9"
          />
        </div>
        <SegmentedTabs
          value={filter}
          onChange={setFilter}
          ariaLabel="Фильтр учеников"
          options={[
            { value: "all", label: "Все", count: students.length },
            { value: "active", label: "Активные", count: students.filter((s) => s.is_active).length },
            { value: "archived", label: "Архив", count: students.filter((s) => !s.is_active).length },
          ]}
        />
      </div>

      {error ? <ErrorBanner message={error} onRetry={loadStudents} /> : null}

      <div className={`grid gap-6 items-start ${selected ? "lg:grid-cols-[minmax(0,1fr)_minmax(0,480px)]" : ""}`}>
        {/* Students table */}
        <section className="rounded-xl border border-line bg-surface overflow-hidden">
          {loading ? (
            <SkeletonRows count={6} />
          ) : filtered.length === 0 ? (
            <EmptyState
              title="Никого не найдено"
              description="Измените фильтр или создайте первую карточку ученика."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-line text-xs font-medium text-ink-subtle">
                    <th className="px-5 py-3">Ученик</th>
                    {isAdmin ? <th className="px-4 py-3 hidden sm:table-cell">Контакты</th> : null}
                    <th className="px-4 py-3">Статус</th>
                    <th className="px-5 py-3 text-right hidden md:table-cell">Добавлен</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {filtered.map((s) => {
                    const active = selectedId === s.id;
                    return (
                      <tr
                        key={s.id}
                        onClick={() => setSelectedId(s.id)}
                        className={`cursor-pointer ${active ? "bg-accent-soft/70" : "hover:bg-surface-subtle"}`}
                      >
                        <td className="px-5 py-3">
                          <div className="flex items-center gap-3 min-w-0">
                            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-accent-soft text-[11px] font-semibold text-accent-ink">
                              {formatInitials(s.full_name)}
                            </span>
                            <span className="truncate font-medium text-ink">{s.full_name}</span>
                          </div>
                        </td>
                        {isAdmin ? (
                          <td className="px-4 py-3 text-xs text-ink-muted hidden sm:table-cell">
                            <span className="block truncate max-w-[200px]">
                              {s.email || s.phone || "—"}
                            </span>
                          </td>
                        ) : null}
                        <td className="px-4 py-3 text-xs whitespace-nowrap">
                          {s.anonymized_at ? (
                            <span className="text-ink-subtle">Обезличен</span>
                          ) : s.is_active ? (
                            <span className="text-emerald-700 dark:text-emerald-400">Активен</span>
                          ) : (
                            <span className="text-ink-subtle">В архиве</span>
                          )}
                          {s.account_linked ? <span className="text-ink-subtle"> · портал</span> : null}
                        </td>
                        <td className="px-5 py-3 text-right font-mono text-xs tabular-nums text-ink-subtle hidden md:table-cell">
                          {formatDate(s.created_at)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Detail pane */}
        {selected ? (
          <aside className="rounded-xl border border-line bg-surface lg:sticky lg:top-20">
            <div className="flex items-start justify-between gap-3 border-b border-line px-5 py-4">
              <div className="min-w-0">
                <h2 className="truncate text-base font-semibold text-ink">{selected.full_name}</h2>
                <p className="text-xs text-ink-subtle">
                  {selected.anonymized_at ? "Обезличен" : selected.is_active ? "Активен" : "В архиве"}
                  {selected.account_linked ? " · связан с аккаунтом" : ""}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedId(null)}
                aria-label="Закрыть карточку"
                className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-ink-muted hover:bg-surface-subtle cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="border-b border-line px-5 py-2.5 overflow-x-auto">
              <SegmentedTabs
                value={tab}
                onChange={setTab}
                ariaLabel="Вкладки карточки ученика"
                options={[
                  { value: "profile", label: "Профиль" },
                  { value: "health", label: "Здоровье" },
                  { value: "plans", label: "Планы" },
                  ...(isAdmin && !selected.anonymized_at && !selected.account_linked
                    ? [{ value: "invite" as const, label: "Доступ" }]
                    : []),
                ]}
              />
            </div>

            <div className="p-5 space-y-4">
              {tab === "profile" ? (
                <>
                  {profileErr ? <ErrorBanner message={profileErr} /> : null}
                  {profileMsg ? <p className="text-xs font-medium text-emerald-700 dark:text-emerald-400">{profileMsg}</p> : null}
                  <form onSubmit={handleSaveProfile} className="space-y-3.5">
                    <Field label="Имя и фамилия">
                      <Input
                        value={editName}
                        onChange={(e) => setEditName(e.target.value)}
                        disabled={!isAdmin || Boolean(selected.anonymized_at)}
                        required
                      />
                    </Field>
                    {isAdmin ? (
                      <>
                        <div className="grid sm:grid-cols-2 gap-3">
                          <Field label="Email">
                            <Input
                              type="email"
                              value={editEmail}
                              onChange={(e) => setEditEmail(e.target.value)}
                              disabled={Boolean(selected.anonymized_at)}
                            />
                          </Field>
                          <Field label="Телефон">
                            <Input
                              value={editPhone}
                              onChange={(e) => setEditPhone(e.target.value)}
                              disabled={Boolean(selected.anonymized_at)}
                            />
                          </Field>
                        </div>
                        <Field label="Заметки преподавателя">
                          <Textarea
                            rows={3}
                            value={editNotes}
                            onChange={(e) => setEditNotes(e.target.value)}
                            disabled={Boolean(selected.anonymized_at)}
                          />
                        </Field>
                        {!selected.anonymized_at ? (
                          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                            <Button type="submit" variant="primary" size="sm" loading={savingProfile}>
                              Сохранить
                            </Button>
                            <div className="flex items-center gap-2">
                              <Button size="sm" variant="secondary" onClick={handleToggleArchive}>
                                {selected.is_active ? "В архив" : "Восстановить"}
                              </Button>
                              <Button size="sm" variant="ghost" onClick={handleAnonymize}>
                                Обезличить
                              </Button>
                            </div>
                          </div>
                        ) : null}
                      </>
                    ) : (
                      <p className="text-xs text-ink-subtle">
                        Контакты и заметки доступны только владельцу и администратору студии.
                      </p>
                    )}
                  </form>
                </>
              ) : null}

              {tab === "health" ? (
                <div className="space-y-4">
                  {healthErr ? <ErrorBanner message={healthErr} /> : null}
                  {healthSaved ? <p className="text-xs font-medium text-emerald-700 dark:text-emerald-400">{healthSaved}</p> : null}

                  <form onSubmit={handleSaveHealth} className="space-y-4">
                    <div className="grid sm:grid-cols-2 gap-3">
                      <Field label="Статус проверки">
                        <Select
                          value={reviewLevel}
                          onChange={(e) => setReviewLevel(e.target.value as ReviewLevel)}
                          disabled={!isAdmin}
                        >
                          {Object.entries(REVIEW_LABELS).map(([val, lbl]) => (
                            <option key={val} value={val}>
                              {lbl}
                            </option>
                          ))}
                        </Select>
                      </Field>
                      <Field label="Макс. интенсивность">
                        <Select
                          value={maxIntensity}
                          onChange={(e) => setMaxIntensity(e.target.value as Intensity)}
                          disabled={!isAdmin}
                        >
                          {Object.entries(INTENSITY_LABELS).map(([val, lbl]) => (
                            <option key={val} value={val}>
                              {lbl}
                            </option>
                          ))}
                        </Select>
                      </Field>
                    </div>

                    <Field label="Ограниченные метки (конфликты с атласом)">
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {allTags.map((tag) => {
                          const active = blockedTags.includes(tag);
                          return (
                            <button
                              key={tag}
                              type="button"
                              disabled={!isAdmin}
                              onClick={() =>
                                setBlockedTags((prev) =>
                                  prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag],
                                )
                              }
                              className={`h-7 px-2.5 rounded-md text-xs font-medium border cursor-pointer disabled:cursor-default ${
                                active
                                  ? "border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 text-red-800 dark:text-red-300"
                                  : "border-line bg-surface-subtle text-ink-muted hover:text-ink"
                              }`}
                            >
                              {tag}
                            </button>
                          );
                        })}
                      </div>
                    </Field>

                    <Field label="Сведения со слов ученика (по одному в строке)">
                      <Textarea
                        rows={3}
                        value={conditionsText}
                        onChange={(e) => setConditionsText(e.target.value)}
                        disabled={!isAdmin}
                        placeholder="Например: чувствительные колени"
                      />
                    </Field>

                    {isAdmin ? (
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label className="inline-flex items-center gap-1.5 text-xs font-medium text-ink-muted hover:text-ink cursor-pointer">
                          <Upload className="h-3.5 w-3.5" />
                          <span>Импорт .txt / .json</span>
                          <input
                            type="file"
                            accept=".txt,.json"
                            className="sr-only"
                            onChange={(e) => handleImportConditions(e.target.files?.[0] || null)}
                          />
                        </label>
                      </div>
                    ) : null}

                    {isAdmin ? (
                      <label className="flex items-start gap-2 text-xs text-ink-muted cursor-pointer">
                        <input
                          type="checkbox"
                          checked={consent}
                          onChange={(e) => setConsent(e.target.checked)}
                          className="mt-0.5 h-4 w-4 accent-[#1f4a3a]"
                        />
                        <span>Согласие ученика на хранение и проверку ограничений зафиксировано.</span>
                      </label>
                    ) : null}

                    <div className="flex flex-wrap items-center gap-2">
                      {isAdmin ? (
                        <Button type="submit" variant="primary" size="sm">
                          Сохранить профиль
                        </Button>
                      ) : null}
                      <Button type="button" variant="secondary" size="sm" onClick={handleRunHealthCheck}>
                        <ShieldCheck className="h-4 w-4" />
                        Проверить атлас
                      </Button>
                      {isAdmin && health?.profile ? (
                        <Button type="button" variant="ghost" size="sm" onClick={handleWithdrawConsent}>
                          Отозвать согласие
                        </Button>
                      ) : null}
                    </div>
                  </form>

                  {checkResults ? (
                    <div className="border-t border-line pt-4 space-y-2">
                      <h3 className="text-xs font-semibold text-ink-muted">
                        Результат проверки (конфликтов: {checkResults.filter((r) => r.status === "blocked").length})
                      </h3>
                      <div className="divide-y divide-line rounded-lg border border-line max-h-60 overflow-y-auto">
                        {checkResults.map((r) => {
                          const ex = health?.exercises.find((e) => e.id === r.id);
                          return (
                            <div key={r.id} className="px-3 py-2 text-xs space-y-1">
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-medium text-ink truncate">{ex?.title || r.id}</span>
                                <span
                                  className={`shrink-0 ${
                                    r.status === "blocked"
                                      ? "text-red-700 dark:text-red-400"
                                      : "text-emerald-700 dark:text-emerald-400"
                                  }`}
                                >
                                  {r.status === "blocked" ? "Конфликт" : "Допустимо"}
                                </span>
                              </div>
                              {r.reasons.length ? (
                                <p className="text-ink-subtle">{r.reasons.join(" ")}</p>
                              ) : null}
                              {r.alternatives.length ? (
                                <p className="text-accent-ink">
                                  Замены: {r.alternatives.map((a) => a.title).join(", ")}
                                </p>
                              ) : null}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ) : null}

                  {isAdmin && auditEntries.length > 0 ? (
                    <div className="border-t border-line pt-4 space-y-2">
                      <h3 className="text-xs font-semibold text-ink-muted">Журнал доступа</h3>
                      <div className="divide-y divide-line text-xs max-h-40 overflow-y-auto">
                        {auditEntries.slice(0, 10).map((entry) => (
                          <div key={entry.id} className="flex items-center justify-between py-1.5 gap-2">
                            <span className="text-ink truncate">
                              {AUDIT_LABELS[entry.action] || entry.action}
                              {entry.actor_name ? ` · ${entry.actor_name}` : ""}
                            </span>
                            <span className="font-mono text-[11px] tabular-nums text-ink-subtle shrink-0">
                              {formatDateTime(entry.created_at)}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : null}
                </div>
              ) : null}

              {tab === "plans" ? (
                <div className="space-y-3">
                  {assignments.length === 0 ? (
                    <p className="text-sm text-ink-muted py-4">Назначенных планов пока нет.</p>
                  ) : (
                    <div className="divide-y divide-line rounded-lg border border-line">
                      {assignments.map((a) => (
                        <div key={a.id} className="p-3 space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <div className="min-w-0">
                              <p className="truncate text-sm font-medium text-ink">{a.title}</p>
                              <p className="text-xs text-ink-subtle">
                                Версия {a.class_version} · {formatDate(a.created_at)}
                              </p>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={async () => {
                                  const full = await apiRequest<ClassAssignment>(
                                    `/students/${selected.id}/class-assignments/${a.id}`,
                                    { orgId: studio.organization_id },
                                  );
                                  setOpenAssignment(full);
                                }}
                              >
                                Открыть
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => handleExportAssignment(a.id)}
                                aria-label="Скачать TXT"
                              >
                                <Download className="h-3.5 w-3.5" />
                              </Button>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {openAssignment ? (
                    <div className="rounded-lg border border-line bg-surface-subtle/50 p-3.5 space-y-2">
                      <p className="text-xs font-semibold text-ink">
                        {openAssignment.title} · {openAssignment.plan.target_minutes} мин
                      </p>
                      <div className="divide-y divide-line text-xs">
                        {openAssignment.plan.blocks.map((b, i) => {
                          const ex = openAssignment.exercises.find((e) => e.id === b.exercise_id);
                          return (
                            <div key={b.id} className="flex justify-between py-1.5 gap-2">
                              <span className="truncate text-ink">
                                {i + 1}. {ex?.title || "Упражнение"}
                              </span>
                              <span className="font-mono tabular-nums text-ink-subtle shrink-0">{b.minutes} мин</span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ) : null}
                </div>
              ) : null}

              {tab === "invite" ? (
                <form onSubmit={handleCreateInvite} className="space-y-4">
                  <p className="text-xs text-ink-muted">
                    Создайте одноразовый код, чтобы ученик мог привязать личный кабинет к этой карточке. Срок действия — 48 часов.
                  </p>
                  <Field label="Email ученика">
                    <Input
                      type="email"
                      value={inviteEmail}
                      onChange={(e) => setInviteEmail(e.target.value)}
                      required
                    />
                  </Field>
                  {inviteErr ? <ErrorBanner message={inviteErr} /> : null}
                  <Button type="submit" variant="primary" size="sm">
                    Создать код
                  </Button>
                  {inviteResult ? (
                    <div className="rounded-lg border border-line bg-surface-subtle p-3 space-y-2">
                      <p className="text-xs text-ink-muted">Одноразовый код приглашения</p>
                      <div className="flex items-center gap-2">
                        <code className="flex-1 truncate font-mono text-xs text-ink">{inviteResult.code}</code>
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => {
                            navigator.clipboard?.writeText(inviteResult.code);
                            setCopied(true);
                          }}
                        >
                          {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                          {copied ? "Скопирован" : "Копировать"}
                        </Button>
                      </div>
                    </div>
                  ) : null}
                </form>
              ) : null}
            </div>
          </aside>
        ) : null}
      </div>

      {/* Add Student Modal */}
      <Modal open={createOpen} title="Новый ученик" onClose={() => setCreateOpen(false)}>
        <form onSubmit={handleCreateStudent} className="space-y-4">
          <Field label="Имя и фамилия">
            <Input value={newName} onChange={(e) => setNewName(e.target.value)} required minLength={2} />
          </Field>
          <div className="grid sm:grid-cols-2 gap-4">
            <Field label="Email">
              <Input type="email" value={newEmail} onChange={(e) => setNewEmail(e.target.value)} />
            </Field>
            <Field label="Телефон">
              <Input value={newPhone} onChange={(e) => setNewPhone(e.target.value)} />
            </Field>
          </div>
          <Field label="Заметки">
            <Textarea rows={3} value={newNotes} onChange={(e) => setNewNotes(e.target.value)} />
          </Field>
          {createErr ? <ErrorBanner message={createErr} /> : null}
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setCreateOpen(false)}>
              Отмена
            </Button>
            <Button type="submit" variant="primary">
              Создать карточку
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
