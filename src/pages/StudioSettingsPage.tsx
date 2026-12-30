import React, { useCallback, useEffect, useState } from "react";
import {
  ArrowRight,
  Check,
  Copy,
  Database,
  Plus,
  RefreshCw,
  Upload,
  UserPlus,
} from "lucide-react";
import { ApiError, apiRequest } from "../lib/api";
import {
  formatDate,
  formatDateTime,
  formatInitials,
  formatRubles,
  ROLE_LABELS,
} from "../lib/format";
import type {
  BusinessSummary,
  KnowledgeSource,
  Membership,
  PaymentSchedule,
  Student,
  StudioMember,
  StudioSettingsResponse,
  User,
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
import { CrmWorkspace } from "../components/CrmWorkspace";
import { MaxBotAdminPanel } from "../components/MaxBotAdminPanel";

const COMMON_TIMEZONES = [
  "Europe/Moscow",
  "Europe/Kaliningrad",
  "Asia/Yekaterinburg",
  "Asia/Novosibirsk",
  "Asia/Vladivostok",
  "Europe/Berlin",
  "Europe/London",
  "UTC",
];

type AdminTab = "business" | "payments" | "trainers" | "maxbot" | "llm" | "rag" | "team";

const TRAINER_STREAM_BLOCKS = [
  "Сегодня",
  "Расписание",
  "Ученики",
  "Занятия и атлас",
  "Библиотека студии",
  "Репетитор и группы",
];

export function StudioSettingsPage({
  studio,
  user,
  initialTab,
  onOpenTeacherStream,
}: {
  studio: Membership;
  user: User;
  initialTab?: AdminTab;
  onOpenTeacherStream?: (teacher: { id: string; name: string }) => void;
}) {
  const orgId = studio.organization_id;
  const isOwner = studio.role === "owner";

  const [tab, setTab] = useState<AdminTab>(initialTab || "business");

  useEffect(() => {
    if (initialTab) setTab(initialTab);
  }, [initialTab]);

  // Business summary
  const [summary, setSummary] = useState<BusinessSummary | null>(null);
  const [summaryLoading, setSummaryLoading] = useState(true);
  const [summaryError, setSummaryError] = useState("");

  // CRM Payment schedules
  const [schedules, setSchedules] = useState<PaymentSchedule[]>([]);
  const [students, setStudents] = useState<Student[]>([]);
  const [psLoading, setPsLoading] = useState(true);
  const [psError, setPsError] = useState("");
  const [newPsOpen, setNewPsOpen] = useState(false);
  const [newPsStudent, setNewPsStudent] = useState("");
  const [newPsInstructor, setNewPsInstructor] = useState("");
  const [newPsSubPlanId, setNewPsSubPlanId] = useState("");
  const [newPsTitle, setNewPsTitle] = useState("");
  const [newPsBase, setNewPsBase] = useState("5600");
  const [newPsDiscount, setNewPsDiscount] = useState("0");
  const [newPsDiscountLabel, setNewPsDiscountLabel] = useState("");
  const [newPsPaid, setNewPsPaid] = useState("0");
  const [newPsDueDate, setNewPsDueDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [newPsNotes, setNewPsNotes] = useState("");
  const [newPsBusy, setNewPsBusy] = useState(false);

  // Create trainer form state
  const [trName, setTrName] = useState("");
  const [trEmail, setTrEmail] = useState("");
  const [trPassword, setTrPassword] = useState("");
  const [trBusy, setTrBusy] = useState(false);
  const [trError, setTrError] = useState("");
  const [createdTrainer, setCreatedTrainer] = useState<{ id: string; name: string; email: string } | null>(null);

  // Team state
  const [members, setMembers] = useState<StudioMember[]>([]);
  const [membersLoading, setMembersLoading] = useState(true);
  const [membersError, setMembersError] = useState("");
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<"teacher" | "admin">("teacher");
  const [inviting, setInviting] = useState(false);
  const [inviteError, setInviteError] = useState("");
  const [inviteResult, setInviteResult] = useState<{ code: string; expires_at: string; email: string } | null>(null);
  const [copied, setCopied] = useState(false);

  // Settings / LLM / RAG state
  const [settings, setSettings] = useState<StudioSettingsResponse | null>(null);
  const [settingsLoading, setSettingsLoading] = useState(true);
  const [settingsError, setSettingsError] = useState("");
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState("");

  const [timezone, setTimezone] = useState("Europe/Moscow");
  const [teacherHealthAccess, setTeacherHealthAccess] = useState(true);
  const [llmProvider, setLlmProvider] = useState<"none" | "ollama" | "gemini">("none");
  const [llmModel, setLlmModel] = useState("gemini-2.5-flash");
  const [llmEndpoint, setLlmEndpoint] = useState("");
  const [agent, setAgent] = useState<"tutor" | "summary">("tutor");
  const [contextTokens, setContextTokens] = useState("4096");
  const [maxOutputTokens, setMaxOutputTokens] = useState("512");
  const [monthlyLimit, setMonthlyLimit] = useState("100000");

  // RAG state
  const [searchBackend, setSearchBackend] = useState<"keywords" | "pgvector" | "faiss">("keywords");
  const [chunkSize, setChunkSize] = useState("900");
  const [chunkOverlap, setChunkOverlap] = useState("120");
  const [topK, setTopK] = useState("5");
  const [sources, setSources] = useState<KnowledgeSource[]>([]);
  const [reindexing, setReindexing] = useState(false);
  const [ragMsg, setRagMsg] = useState("");
  const [uploadOpen, setUploadOpen] = useState(false);
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploadTitle, setUploadTitle] = useState("");
  const [uploading, setUploading] = useState(false);
  const [textOpen, setTextOpen] = useState(false);
  const [textTitle, setTextTitle] = useState("");
  const [textBody, setTextBody] = useState("");
  const [textSaving, setTextSaving] = useState(false);

  const loadSummary = useCallback(async () => {
    setSummaryLoading(true);
    setSummaryError("");
    try {
      const data = await apiRequest<BusinessSummary>("/studio/business-summary", { orgId });
      setSummary(data);
    } catch (err) {
      setSummaryError(err instanceof ApiError ? err.message : "Не удалось загрузить сводку.");
    } finally {
      setSummaryLoading(false);
    }
  }, [orgId]);

  const loadPayments = useCallback(async () => {
    setPsLoading(true);
    setPsError("");
    try {
      const [ps, st] = await Promise.all([
        apiRequest<PaymentSchedule[]>("/payment-schedules", { orgId }),
        apiRequest<Student[]>("/students", { orgId, query: { limit: 100 } }),
      ]);
      setSchedules(ps);
      setStudents(st);
      if (st[0]) setNewPsStudent((prev) => prev || st[0].id);
    } catch (err) {
      setPsError(err instanceof ApiError ? err.message : "Не удалось загрузить графики платежей.");
    } finally {
      setPsLoading(false);
    }
  }, [orgId]);

  const loadMembers = useCallback(async () => {
    setMembersLoading(true);
    setMembersError("");
    try {
      const list = await apiRequest<StudioMember[]>(`/organizations/${orgId}/members`, { orgId });
      setMembers(list);
    } catch (err) {
      setMembersError(err instanceof ApiError ? err.message : "Не удалось загрузить команду.");
    } finally {
      setMembersLoading(false);
    }
  }, [orgId]);

  const loadSettings = useCallback(async () => {
    setSettingsLoading(true);
    setSettingsError("");
    try {
      const [data, src] = await Promise.all([
        apiRequest<StudioSettingsResponse>("/studio/settings", { orgId }),
        apiRequest<KnowledgeSource[]>("/knowledge/sources", { orgId }).catch(() => []),
      ]);
      setSettings(data);
      setSources(src);
      setTimezone(data.config.timezone);
      setSearchBackend(data.config.search_backend);
      setTeacherHealthAccess(Boolean(data.config.teacher_health_access));
      setLlmProvider(data.config.llm_provider);
      setLlmModel(data.config.llm_model || "gemini-2.5-flash");
      setLlmEndpoint(data.config.llm_endpoint || "");
      setAgent(data.config.agent || "tutor");
      setContextTokens(String(data.config.context_tokens || 4096));
      setMaxOutputTokens(String(data.config.max_output_tokens || 512));
      setMonthlyLimit(String(data.config.monthly_token_limit || 100000));
      setChunkSize(String(data.config.rag_chunk_size || 900));
      setChunkOverlap(String(data.config.rag_chunk_overlap || 120));
      setTopK(String(data.config.rag_top_k || 5));
    } catch (err) {
      setSettingsError(err instanceof ApiError ? err.message : "Не удалось загрузить настройки.");
    } finally {
      setSettingsLoading(false);
    }
  }, [orgId]);

  useEffect(() => {
    void loadSummary();
    void loadPayments();
    void loadMembers();
    void loadSettings();
  }, [loadSummary, loadPayments, loadMembers, loadSettings]);

  const saveConfigPatch = async (e: React.FormEvent, msg: string) => {
    e.preventDefault();
    if (!settings) return;
    setSaving(true);
    setSettingsError("");
    setSavedMsg("");
    try {
      const updated = await apiRequest<StudioSettingsResponse>("/studio/settings", {
        method: "PUT",
        orgId,
        body: {
          version: settings.version,
          config: {
            ...settings.config,
            timezone,
            teacher_health_access: teacherHealthAccess,
            search_backend: searchBackend,
            rag_chunk_size: Math.max(200, Number(chunkSize) || 900),
            rag_chunk_overlap: Math.max(0, Number(chunkOverlap) || 120),
            rag_top_k: Math.max(1, Math.min(20, Number(topK) || 5)),
            llm_provider: llmProvider,
            llm_model: llmModel.trim(),
            llm_endpoint: llmEndpoint.trim(),
            agent,
            context_tokens: Math.max(512, Number(contextTokens) || 4096),
            max_output_tokens: Math.max(64, Number(maxOutputTokens) || 512),
            monthly_token_limit: Math.max(0, Number(monthlyLimit) || 0),
          },
        },
      });
      setSettings(updated);
      setSavedMsg(msg);
    } catch (err) {
      setSettingsError(err instanceof ApiError ? err.message : "Не удалось сохранить настройки.");
    } finally {
      setSaving(false);
    }
  };

  const handleReindexAll = async () => {
    setReindexing(true);
    setRagMsg("");
    setSettingsError("");
    try {
      const res = await apiRequest<{ reindexed: number; total_chunks: number }>(
        "/studio/rag/reindex-all",
        { method: "POST", orgId },
      );
      setRagMsg(`Переиндексация завершена: документов ${res.reindexed}, фрагментов в индексе ${res.total_chunks}.`);
      await Promise.all([loadSettings(), loadSummary()]);
    } catch (err) {
      setSettingsError(err instanceof ApiError ? err.message : "Не удалось выполнить переиндексацию.");
    } finally {
      setReindexing(false);
    }
  };

  const handleUploadRagFile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!uploadFile) return;
    setUploading(true);
    setSettingsError("");
    try {
      const form = new FormData();
      form.append("file", uploadFile);
      if (uploadTitle.trim()) form.append("title", uploadTitle.trim());
      await apiRequest<KnowledgeSource>("/knowledge/sources/upload", {
        method: "POST",
        orgId,
        body: form,
      });
      setUploadOpen(false);
      setUploadFile(null);
      setUploadTitle("");
      setRagMsg("Документ загружен и проиндексирован.");
      await Promise.all([loadSettings(), loadSummary()]);
    } catch (err) {
      setSettingsError(err instanceof ApiError ? err.message : "Не удалось загрузить файл.");
    } finally {
      setUploading(false);
    }
  };

  const handleCreateRagText = async (e: React.FormEvent) => {
    e.preventDefault();
    if (textTitle.trim().length < 2 || !textBody.trim()) return;
    setTextSaving(true);
    setSettingsError("");
    try {
      await apiRequest<KnowledgeSource>("/knowledge/sources", {
        method: "POST",
        orgId,
        body: { title: textTitle.trim(), source_type: "markdown", content: textBody.trim() },
      });
      setTextOpen(false);
      setTextTitle("");
      setTextBody("");
      setRagMsg("Контент добавлен и проиндексирован.");
      await Promise.all([loadSettings(), loadSummary()]);
    } catch (err) {
      setSettingsError(err instanceof ApiError ? err.message : "Не удалось сохранить текст.");
    } finally {
      setTextSaving(false);
    }
  };

  const handleCreatePaymentSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newPsStudent || newPsTitle.trim().length < 2) return;
    setNewPsBusy(true);
    setPsError("");
    try {
      await apiRequest<PaymentSchedule>("/payment-schedules", {
        method: "POST",
        orgId,
        body: {
          student_id: newPsStudent,
          instructor_id: newPsInstructor || null,
          subscription_plan_id: newPsSubPlanId || null,
          title: newPsTitle.trim(),
          base_amount_minor: Math.max(0, Math.round((Number(newPsBase) || 0) * 100)),
          discount_minor: Math.max(0, Math.round((Number(newPsDiscount) || 0) * 100)),
          discount_label: newPsDiscountLabel.trim() || null,
          paid_amount_minor: Math.max(0, Math.round((Number(newPsPaid) || 0) * 100)),
          due_date: newPsDueDate ? new Date(`${newPsDueDate}T12:00:00Z`).toISOString() : null,
          notes: newPsNotes.trim() || null,
        },
      });
      setNewPsOpen(false);
      setNewPsTitle("");
      setNewPsInstructor("");
      setNewPsSubPlanId("");
      setNewPsDiscount("0");
      setNewPsDiscountLabel("");
      setNewPsPaid("0");
      setNewPsDueDate(new Date().toISOString().slice(0, 10));
      setNewPsNotes("");
      await Promise.all([loadPayments(), loadSummary()]);
    } catch (err) {
      setPsError(err instanceof ApiError ? err.message : "Не удалось создать график платежей.");
    } finally {
      setNewPsBusy(false);
    }
  };

  const handleCreateTrainer = async (e: React.FormEvent) => {
    e.preventDefault();
    setTrError("");
    setCreatedTrainer(null);
    setTrBusy(true);
    try {
      const created = await apiRequest<StudioMember>(`/organizations/${orgId}/teachers`, {
        method: "POST",
        orgId,
        body: {
          full_name: trName.trim(),
          email: trEmail.trim(),
          password: trPassword,
        },
      });
      setCreatedTrainer({
        id: created.user.id,
        name: created.user.full_name,
        email: created.user.email,
      });
      setTrName("");
      setTrEmail("");
      setTrPassword("");
      await Promise.all([loadMembers(), loadSummary()]);
    } catch (err) {
      setTrError(err instanceof ApiError ? err.message : "Не удалось создать преподавателя.");
    } finally {
      setTrBusy(false);
    }
  };

  const handleInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    setInviteError("");
    setInviteResult(null);
    setInviting(true);
    try {
      const res = await apiRequest<{ code: string; expires_at: string }>("/studio/invitations", {
        method: "POST",
        orgId,
        body: { email: inviteEmail.trim(), role: inviteRole },
      });
      setInviteResult({ ...res, email: inviteEmail.trim() });
      setInviteEmail("");
      setCopied(false);
    } catch (err) {
      setInviteError(err instanceof ApiError ? err.message : "Не удалось создать приглашение.");
    } finally {
      setInviting(false);
    }
  };

  const handleCopyCode = async () => {
    if (!inviteResult?.code) return;
    try {
      await navigator.clipboard.writeText(inviteResult.code);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-serif text-3xl sm:text-4xl font-semibold tracking-tight text-ink">
            Админка
          </h1>
          <p className="mt-1 text-sm text-ink-muted">
            {studio.name} · Бизнес-сводка, CRM и графики платежей, выбор LLM, RAG и настройки студии.
          </p>
        </div>
        <div className="overflow-x-auto max-w-full">
          <SegmentedTabs
            value={tab}
            onChange={(next) => {
              setTab(next);
              setSavedMsg("");
              setRagMsg("");
            }}
            ariaLabel="Разделы админки"
            options={[
              { value: "business", label: "Бизнес-сводка" },
              { value: "payments", label: "CRM и платежи", count: schedules.length },
              { value: "trainers", label: "Для тренеров", count: members.filter((m) => m.role !== "student").length },
              { value: "maxbot", label: "MAX-бот ученика" },
              { value: "llm", label: "LLM и модели" },
              { value: "rag", label: "RAG", count: sources.length },
              { value: "team", label: "Настройки и команда", count: members.length },
            ]}
          />
        </div>
      </div>

      {/* BUSINESS SUMMARY */}
      {tab === "business" ? (
        <div className="space-y-6">
          {summaryError ? <ErrorBanner message={summaryError} onRetry={loadSummary} /> : null}
          {summaryLoading ? (
            <section className="rounded-xl border border-line bg-surface">
              <SkeletonRows count={4} />
            </section>
          ) : summary ? (
            <>
              <section className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-line rounded-xl border border-line bg-surface">
                <div className="p-5">
                  <p className="text-xs text-ink-muted">Оплачено</p>
                  <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
                    {formatRubles(summary.total_paid_minor)}
                  </p>
                  <p className="mt-1 text-xs text-ink-subtle font-mono tabular-nums">
                    план {formatRubles(summary.total_expected_minor)}
                  </p>
                </div>
                <div className="p-5">
                  <p className="text-xs text-ink-muted">Задолженность</p>
                  <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-red-600 dark:text-red-400">
                    {formatRubles(summary.total_debt_minor)}
                  </p>
                  <p className="mt-1 text-xs text-ink-subtle font-mono tabular-nums">
                    скидки {formatRubles(summary.total_discount_minor)}
                  </p>
                </div>
                <div className="p-5">
                  <p className="text-xs text-ink-muted">Загрузка залов</p>
                  <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-ink">
                    {summary.avg_fill_rate}%
                  </p>
                  <p className="mt-1 text-xs text-ink-subtle font-mono tabular-nums">
                    посещаемость {summary.attendance_rate}%
                  </p>
                </div>
                <div className="p-5">
                  <p className="text-xs text-ink-muted">RAG-индекс</p>
                  <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-ink">
                    {summary.rag.indexed_sources} / {summary.rag.total_sources}
                  </p>
                  <p className="mt-1 text-xs text-ink-subtle font-mono tabular-nums">
                    {summary.rag.total_chunks} фрагм. · ученикам {summary.rag.student_visible_sources}
                  </p>
                </div>
              </section>

              <section className="rounded-xl border border-line bg-surface overflow-hidden">
                <div className="border-b border-line px-6 py-4 flex items-center justify-between">
                  <h2 className="text-sm font-semibold text-ink">Потоки преподавателей</h2>
                  <span className="text-xs text-ink-subtle">Изолированные группы и выручка</span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="border-b border-line bg-surface-subtle/50 text-xs text-ink-muted">
                      <tr>
                        <th className="px-6 py-3 text-left font-medium">Преподаватель</th>
                        <th className="px-4 py-3 text-right font-medium">Занятий</th>
                        <th className="px-4 py-3 text-right font-medium">Учеников</th>
                        <th className="px-4 py-3 text-right font-medium">Оплачено</th>
                        <th className="px-6 py-3 text-right font-medium">Долг</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {summary.instructors.map((ins) => (
                        <tr key={ins.id} className="hover:bg-surface-subtle/40">
                          <td className="px-6 py-3.5 font-medium text-ink">{ins.name}</td>
                          <td className="px-4 py-3.5 text-right font-mono tabular-nums text-ink-muted">
                            {ins.classes_count}
                          </td>
                          <td className="px-4 py-3.5 text-right font-mono tabular-nums text-ink-muted">
                            {ins.students_count}
                          </td>
                          <td className="px-4 py-3.5 text-right font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                            {formatRubles(ins.paid_minor)}
                          </td>
                          <td className="px-6 py-3.5 text-right font-mono tabular-nums text-red-600 dark:text-red-400">
                            {formatRubles(ins.debt_minor)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            </>
          ) : null}
        </div>
      ) : null}

      {/* CRM CLASSIC TABLES */}
      {tab === "payments" ? (
        <CrmWorkspace
          orgId={orgId}
          members={members}
          schedules={schedules}
          students={students}
          loading={psLoading}
          error={psError}
          onReload={async () => {
            await Promise.all([loadPayments(), loadSummary()]);
          }}
          onOpenNewPayment={(defaults) => {
            setNewPsInstructor(defaults?.instructorId || "");
            setNewPsSubPlanId(defaults?.subPlanId || "");
            if (defaults?.title) setNewPsTitle(defaults.title);
            if (defaults?.priceRub) setNewPsBase(defaults.priceRub);
            setNewPsOpen(true);
          }}
        />
      ) : null}

      {/* STUDENT MAX-BOT PREVIEW & SETTINGS */}
      {tab === "maxbot" ? (
        <MaxBotAdminPanel orgId={orgId} studioName={studio.name} />
      ) : null}

      {/* TRAINER ISOLATED STREAMS FORM */}
      {tab === "trainers" ? (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px] items-start">
          <section className="rounded-xl border border-line bg-surface overflow-hidden">
            <div className="border-b border-line px-6 py-4 space-y-1">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-ink">Изолированные потоки преподавателей</h2>
                <span className="font-mono text-xs tabular-nums text-ink-subtle">
                  {members.filter((m) => m.role !== "student").length}
                </span>
              </div>
              <p className="text-xs text-ink-muted">
                У каждого тренера свой изолированный поток со всеми 6 блоками: {TRAINER_STREAM_BLOCKS.join(" · ")}.
              </p>
            </div>

            {membersLoading ? (
              <SkeletonRows count={3} />
            ) : (
              <div className="divide-y divide-line">
                {members
                  .filter((m) => m.role !== "student")
                  .map((m) => {
                    const stats = summary?.instructors.find((ins) => ins.id === m.user.id);
                    return (
                      <div key={m.id} className="px-6 py-4 flex flex-wrap items-center justify-between gap-4 hover:bg-surface-subtle/40">
                        <div className="flex items-start gap-3 min-w-0">
                          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-surface-subtle border border-line text-xs font-semibold text-ink">
                            {formatInitials(m.user.full_name)}
                          </span>
                          <div className="min-w-0 space-y-1">
                            <p className="text-sm font-semibold text-ink truncate">
                              {m.user.full_name}
                              <span className="ml-2 text-xs font-normal text-ink-subtle">
                                {m.role === "teacher" ? "Преподаватель" : ROLE_LABELS[m.role]}
                              </span>
                            </p>
                            <p className="text-xs text-ink-muted truncate">{m.user.email}</p>
                            <p className="text-xs text-ink-subtle font-mono tabular-nums">
                              Занятий: {stats?.classes_count ?? 0} · Учеников: {stats?.students_count ?? 0} · Оплачено:{" "}
                              <span className="text-emerald-600 dark:text-emerald-400">
                                {formatRubles(stats?.paid_minor ?? 0)}
                              </span>{" "}
                              · Долг:{" "}
                              <span className="text-red-600 dark:text-red-400">
                                {formatRubles(stats?.debt_minor ?? 0)}
                              </span>
                            </p>
                          </div>
                        </div>

                        {onOpenTeacherStream ? (
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() =>
                              onOpenTeacherStream({ id: m.user.id, name: m.user.full_name })
                            }
                          >
                            Открыть поток
                            <ArrowRight className="h-3.5 w-3.5" />
                          </Button>
                        ) : null}
                      </div>
                    );
                  })}
              </div>
            )}
          </section>

          <section className="rounded-xl border border-line bg-surface p-6 space-y-4">
            <div className="flex items-center gap-2">
              <UserPlus className="h-4 w-4 text-accent-ink" />
              <h2 className="text-sm font-semibold text-ink">Добавить тренера</h2>
            </div>
            <p className="text-xs text-ink-muted">
              Создаётся отдельный аккаунт преподавателя с личным изолированным потоком из всех шести разделов.
            </p>
            <form className="grid gap-4" onSubmit={handleCreateTrainer}>
              <Field label="ФИО преподавателя">
                <Input
                  required
                  value={trName}
                  onChange={(e) => setTrName(e.target.value)}
                  placeholder="Мария Соколова"
                />
              </Field>
              <Field label="Email для входа">
                <Input
                  type="email"
                  required
                  value={trEmail}
                  onChange={(e) => setTrEmail(e.target.value)}
                  placeholder="trainer@yogaos.ru"
                />
              </Field>
              <Field label="Пароль" hint="Минимум 6 символов">
                <Input
                  type="password"
                  required
                  minLength={6}
                  value={trPassword}
                  onChange={(e) => setTrPassword(e.target.value)}
                  placeholder="••••••"
                />
              </Field>
              {trError ? <ErrorBanner message={trError} /> : null}
              <Button type="submit" variant="primary" loading={trBusy}>
                Создать поток тренера
              </Button>
            </form>

            {createdTrainer ? (
              <div className="rounded-lg border border-line bg-accent-soft/50 p-4 space-y-2.5">
                <p className="text-xs font-medium text-accent-ink">
                  Поток создан: {createdTrainer.name} ({createdTrainer.email})
                </p>
                {onOpenTeacherStream ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() =>
                      onOpenTeacherStream({ id: createdTrainer.id, name: createdTrainer.name })
                    }
                  >
                    Открыть поток
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Button>
                ) : null}
              </div>
            ) : null}
          </section>
        </div>
      ) : null}

      {/* LLM CONFIGURATION */}
      {tab === "llm" ? (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px] items-start">
          <section className="rounded-xl border border-line bg-surface p-6">
            {settingsError ? <div className="mb-4"><ErrorBanner message={settingsError} onRetry={loadSettings} /></div> : null}
            {savedMsg ? (
              <div className="mb-4 rounded-lg border border-line bg-accent-soft/60 px-4 py-2.5 text-sm font-medium text-accent-ink">
                {savedMsg}
              </div>
            ) : null}
            {settingsLoading ? (
              <SkeletonRows count={4} />
            ) : (
              <form className="grid gap-5 max-w-xl" onSubmit={(e) => void saveConfigPatch(e, "Параметры LLM сохранены.")}>
                <Field label="Провайдер LLM" hint="Выберите движок генерации для репетитора и сводок.">
                  <Select value={llmProvider} onChange={(e) => setLlmProvider(e.target.value as "none" | "ollama" | "gemini")}>
                    <option value="none">Только точный поиск по цитатам (без LLM)</option>
                    <option value="gemini">Облачная модель (Gemini)</option>
                    <option value="ollama">Локальная модель (Ollama)</option>
                  </Select>
                </Field>
                <div className="grid sm:grid-cols-2 gap-4">
                  <Field label="Модель">
                    <Input value={llmModel} onChange={(e) => setLlmModel(e.target.value)} placeholder="gemini-2.5-flash / qwen2.5:7b" />
                  </Field>
                  <Field label="Режим агента">
                    <Select value={agent} onChange={(e) => setAgent(e.target.value as "tutor" | "summary")}>
                      <option value="tutor">Репетитор (ответы с цитатами)</option>
                      <option value="summary">Методист-редактор (сводки)</option>
                    </Select>
                  </Field>
                </div>
                {llmProvider === "ollama" ? (
                  <Field label="Адрес сервера Ollama" hint="Например: http://localhost:11434">
                    <Input value={llmEndpoint} onChange={(e) => setLlmEndpoint(e.target.value)} placeholder="http://localhost:11434" />
                  </Field>
                ) : null}
                <div className="grid sm:grid-cols-3 gap-4">
                  <Field label="Контекст (токены)">
                    <Input type="number" min={512} value={contextTokens} onChange={(e) => setContextTokens(e.target.value)} className="font-mono tabular-nums" />
                  </Field>
                  <Field label="Макс. ответ">
                    <Input type="number" min={64} value={maxOutputTokens} onChange={(e) => setMaxOutputTokens(e.target.value)} className="font-mono tabular-nums" />
                  </Field>
                  <Field label="Лимит на месяц">
                    <Input type="number" min={0} step={1000} value={monthlyLimit} onChange={(e) => setMonthlyLimit(e.target.value)} className="font-mono tabular-nums" />
                  </Field>
                </div>
                <div className="pt-1">
                  <Button type="submit" variant="primary" loading={saving}>
                    Сохранить настройки LLM
                  </Button>
                </div>
              </form>
            )}
          </section>

          {settings ? (
            <aside className="rounded-xl border border-line bg-surface p-6 space-y-4">
              <h2 className="text-sm font-semibold text-ink">Расход за {settings.month}</h2>
              <div className="divide-y divide-line text-sm">
                <div className="flex items-center justify-between py-2.5">
                  <span className="text-ink-muted">Запросов</span>
                  <span className="font-mono tabular-nums font-semibold text-ink">{settings.usage.requests}</span>
                </div>
                <div className="flex items-center justify-between py-2.5">
                  <span className="text-ink-muted">Входные токены</span>
                  <span className="font-mono tabular-nums text-ink">{settings.usage.input_tokens.toLocaleString("ru-RU")}</span>
                </div>
                <div className="flex items-center justify-between py-2.5">
                  <span className="text-ink-muted">Выходные токены</span>
                  <span className="font-mono tabular-nums text-ink">{settings.usage.output_tokens.toLocaleString("ru-RU")}</span>
                </div>
              </div>
              <p className="text-[11px] text-ink-subtle font-mono tabular-nums">Версия конфигурации: v{settings.version}</p>
            </aside>
          ) : null}
        </div>
      ) : null}

      {/* RAG & VECTORIZATION */}
      {tab === "rag" ? (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px] items-start">
          <section className="rounded-xl border border-line bg-surface p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Database className="h-4 w-4 text-accent-ink" />
                <h2 className="text-sm font-semibold text-ink">Параметры индексации и векторизации</h2>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="secondary" onClick={() => setUploadOpen(true)}>
                  <Upload className="h-3.5 w-3.5" />
                  Документ
                </Button>
                <Button size="sm" variant="secondary" onClick={() => setTextOpen(true)}>
                  <Plus className="h-3.5 w-3.5" />
                  Контент
                </Button>
                <Button size="sm" variant="primary" loading={reindexing} onClick={handleReindexAll}>
                  <RefreshCw className="h-3.5 w-3.5" />
                  Переиндексировать все
                </Button>
              </div>
            </div>

            {ragMsg ? (
              <div className="rounded-lg border border-line bg-accent-soft/60 px-4 py-2.5 text-sm font-medium text-accent-ink">
                {ragMsg}
              </div>
            ) : null}
            {savedMsg ? (
              <div className="rounded-lg border border-line bg-accent-soft/60 px-4 py-2.5 text-sm font-medium text-accent-ink">
                {savedMsg}
              </div>
            ) : null}
            {settingsError ? <ErrorBanner message={settingsError} /> : null}

            <form className="grid gap-4 max-w-xl" onSubmit={(e) => void saveConfigPatch(e, "Параметры RAG сохранены.")}>
              <Field label="Бэкенд поиска / векторизации">
                <Select value={searchBackend} onChange={(e) => setSearchBackend(e.target.value as "keywords" | "pgvector" | "faiss")}>
                  <option value="keywords">Ключевые слова (встроенный индекс)</option>
                  <option value="pgvector">Векторный индекс (pgvector / bge-m3)</option>
                </Select>
              </Field>
              <div className="grid sm:grid-cols-3 gap-4">
                <Field label="Размер фрагмента">
                  <Input type="number" min={200} max={4000} value={chunkSize} onChange={(e) => setChunkSize(e.target.value)} className="font-mono tabular-nums" />
                </Field>
                <Field label="Перекрытие">
                  <Input type="number" min={0} max={1000} value={chunkOverlap} onChange={(e) => setChunkOverlap(e.target.value)} className="font-mono tabular-nums" />
                </Field>
                <Field label="Топ-K цитат">
                  <Input type="number" min={1} max={20} value={topK} onChange={(e) => setTopK(e.target.value)} className="font-mono tabular-nums" />
                </Field>
              </div>
              <div className="pt-1">
                <Button type="submit" variant="primary" loading={saving}>
                  Сохранить параметры RAG
                </Button>
              </div>
            </form>
          </section>

          <aside className="rounded-xl border border-line bg-surface overflow-hidden">
            <div className="border-b border-line px-5 py-3.5 flex items-center justify-between">
              <h3 className="text-xs font-semibold text-ink">Документы в базе</h3>
              <span className="font-mono text-xs tabular-nums text-ink-subtle">{sources.length}</span>
            </div>
            <div className="divide-y divide-line max-h-[380px] overflow-y-auto">
              {sources.map((src) => (
                <div key={src.id} className="px-5 py-3 text-xs space-y-0.5">
                  <p className="font-medium text-ink truncate">{src.title}</p>
                  <p className="text-ink-subtle font-mono tabular-nums">
                    {src.source_type} · {src.status === "indexed" ? "в индексе" : src.status}
                    {typeof src.chunk_count === "number" ? ` · ${src.chunk_count} фр.` : ""}
                    {src.student_visible ? " · ученикам" : ""}
                  </p>
                </div>
              ))}
            </div>
          </aside>
        </div>
      ) : null}

      {/* TEAM & STUDIO SETTINGS */}
      {tab === "team" ? (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px] items-start">
          <div className="space-y-6">
            <section className="rounded-xl border border-line bg-surface p-6">
              {savedMsg ? (
                <div className="mb-4 rounded-lg border border-line bg-accent-soft/60 px-4 py-2.5 text-sm font-medium text-accent-ink">
                  {savedMsg}
                </div>
              ) : null}
              <form className="grid gap-4 max-w-xl" onSubmit={(e) => void saveConfigPatch(e, "Настройки студии сохранены.")}>
                <Field label="Часовой пояс студии">
                  <Select value={timezone} onChange={(e) => setTimezone(e.target.value)}>
                    {COMMON_TIMEZONES.map((tz) => (
                      <option key={tz} value={tz}>{tz}</option>
                    ))}
                  </Select>
                </Field>
                <label className="flex items-start gap-3 rounded-lg border border-line bg-canvas/50 p-4 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={teacherHealthAccess}
                    onChange={(e) => setTeacherHealthAccess(e.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded accent-[#1f4a3a]"
                  />
                  <span className="grid gap-0.5">
                    <span className="text-sm font-medium text-ink">
                      Доступ преподавателей к ограничениям практики
                    </span>
                    <span className="text-xs text-ink-muted">
                      Позволяет тренерам видеть обезличенные предупреждения в своём изолированном потоке.
                    </span>
                  </span>
                </label>
                <div className="pt-1">
                  <Button type="submit" variant="primary" loading={saving}>
                    Сохранить настройки студии
                  </Button>
                </div>
              </form>
            </section>

            <section className="rounded-xl border border-line bg-surface overflow-hidden">
              <div className="border-b border-line px-6 py-4 flex items-center justify-between">
                <h2 className="text-sm font-semibold text-ink">Команда студии</h2>
                <span className="font-mono text-xs tabular-nums text-ink-subtle">{members.length}</span>
              </div>
              {membersError ? (
                <div className="p-5"><ErrorBanner message={membersError} onRetry={loadMembers} /></div>
              ) : membersLoading ? (
                <SkeletonRows count={3} />
              ) : (
                <div className="divide-y divide-line">
                  {members.map((m) => (
                    <div key={m.id} className="flex items-center justify-between gap-4 px-6 py-4">
                      <div className="flex items-center gap-3 min-w-0">
                        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-surface-subtle border border-line text-xs font-semibold text-ink">
                          {formatInitials(m.user.full_name)}
                        </span>
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium text-ink">
                            {m.user.full_name}
                            {m.user.id === user.id ? <span className="ml-2 text-xs font-normal text-ink-subtle">(вы)</span> : null}
                          </p>
                          <p className="truncate text-xs text-ink-muted">{m.user.email}</p>
                        </div>
                      </div>
                      <span className="text-xs font-medium text-ink-muted shrink-0">
                        {m.role === "teacher" ? "Преподаватель (изолированный поток)" : ROLE_LABELS[m.role]}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>

          <section className="rounded-xl border border-line bg-surface p-6 space-y-4">
            <div className="flex items-center gap-2">
              <UserPlus className="h-4 w-4 text-accent-ink" />
              <h2 className="text-sm font-semibold text-ink">Пригласить сотрудника</h2>
            </div>
            {!isOwner ? (
              <p className="text-sm text-ink-muted">
                Приглашать преподавателей и администраторов может только владелец студии.
              </p>
            ) : (
              <form className="grid gap-4" onSubmit={handleInvite}>
                <Field label="Email сотрудника">
                  <Input type="email" required value={inviteEmail} onChange={(e) => setInviteEmail(e.target.value)} placeholder="teacher@studio.ru" />
                </Field>
                <Field label="Роль">
                  <Select value={inviteRole} onChange={(e) => setInviteRole(e.target.value as "teacher" | "admin")}>
                    <option value="teacher">Преподаватель (свой поток)</option>
                    <option value="admin">Администратор</option>
                  </Select>
                </Field>
                {inviteError ? <ErrorBanner message={inviteError} /> : null}
                <Button type="submit" variant="primary" loading={inviting}>
                  Сгенерировать код
                </Button>
              </form>
            )}
            {inviteResult ? (
              <div className="rounded-lg border border-line bg-accent-soft/50 p-4 space-y-2.5">
                <p className="text-xs font-medium text-accent-ink">Код для {inviteResult.email}</p>
                <p className="font-mono text-xs break-all text-ink bg-surface border border-line rounded-md px-3 py-2">{inviteResult.code}</p>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] text-ink-subtle">До {formatDateTime(inviteResult.expires_at)}</span>
                  <Button variant="secondary" size="sm" onClick={handleCopyCode}>
                    {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                    {copied ? "Скопировано" : "Копировать"}
                  </Button>
                </div>
              </div>
            ) : null}
          </section>
        </div>
      ) : null}

      {/* Modals */}
      <Modal open={newPsOpen} title="Новый график платежей" onClose={() => setNewPsOpen(false)}>
        <form className="grid gap-4" onSubmit={handleCreatePaymentSchedule}>
          <Field label="Ученик">
            <Select value={newPsStudent} onChange={(e) => setNewPsStudent(e.target.value)} required>
              {students.map((st) => (
                <option key={st.id} value={st.id}>{st.full_name}</option>
              ))}
            </Select>
          </Field>
          <Field label="Название абонемента">
            <Input value={newPsTitle} onChange={(e) => setNewPsTitle(e.target.value)} placeholder="Абонемент · 8 занятий" required />
          </Field>
          <div className="grid sm:grid-cols-3 gap-3">
            <Field label="Сумма, ₽">
              <Input type="number" min={0} value={newPsBase} onChange={(e) => setNewPsBase(e.target.value)} className="font-mono tabular-nums" />
            </Field>
            <Field label="Скидка, ₽">
              <Input type="number" min={0} value={newPsDiscount} onChange={(e) => setNewPsDiscount(e.target.value)} className="font-mono tabular-nums" />
            </Field>
            <Field label="Оплачено, ₽">
              <Input type="number" min={0} value={newPsPaid} onChange={(e) => setNewPsPaid(e.target.value)} className="font-mono tabular-nums" />
            </Field>
          </div>
          <div className="grid sm:grid-cols-2 gap-3">
            <Field label="Дата платежа">
              <Input type="date" value={newPsDueDate} onChange={(e) => setNewPsDueDate(e.target.value)} required className="font-mono" />
            </Field>
            <Field label="Причина скидки">
              <Input value={newPsDiscountLabel} onChange={(e) => setNewPsDiscountLabel(e.target.value)} placeholder="Например: Семейная 10%" />
            </Field>
          </div>
          <Field label="Заметки">
            <Textarea rows={2} value={newPsNotes} onChange={(e) => setNewPsNotes(e.target.value)} />
          </Field>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setNewPsOpen(false)}>Отмена</Button>
            <Button type="submit" variant="primary" loading={newPsBusy}>Создать</Button>
          </div>
        </form>
      </Modal>

      <Modal open={uploadOpen} title="Загрузить документ в RAG" onClose={() => setUploadOpen(false)}>
        <form className="grid gap-4" onSubmit={handleUploadRagFile}>
          <Field label="Файл (.txt, .md, .pdf, .docx)">
            <input
              type="file"
              accept=".txt,.md,.csv,.json,.pdf,.docx"
              onChange={(e) => setUploadFile(e.target.files?.[0] || null)}
              className="block w-full text-sm text-ink-muted file:mr-3 file:rounded-lg file:border file:border-line file:bg-surface-subtle file:px-3 file:py-2 file:text-xs file:font-medium file:text-ink cursor-pointer"
            />
          </Field>
          <Field label="Название">
            <Input value={uploadTitle} onChange={(e) => setUploadTitle(e.target.value)} placeholder="Опционально" />
          </Field>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setUploadOpen(false)}>Отмена</Button>
            <Button type="submit" variant="primary" loading={uploading}>Загрузить и индексировать</Button>
          </div>
        </form>
      </Modal>

      <Modal open={textOpen} title="Добавить контент в RAG" onClose={() => setTextOpen(false)} wide>
        <form className="grid gap-4" onSubmit={handleCreateRagText}>
          <Field label="Заголовок">
            <Input value={textTitle} onChange={(e) => setTextTitle(e.target.value)} required />
          </Field>
          <Field label="Текст">
            <Textarea rows={8} value={textBody} onChange={(e) => setTextBody(e.target.value)} required />
          </Field>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setTextOpen(false)}>Отмена</Button>
            <Button type="submit" variant="primary" loading={textSaving}>Сохранить и индексировать</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
