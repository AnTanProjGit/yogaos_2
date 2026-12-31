import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Bell,
  BookOpen,
  Calendar,
  Check,
  CreditCard,
  LogOut,
  MessageSquare,
  Moon,
  Plus,
  Search,
  Send,
  Sun,
  Ticket,
  User as UserIcon,
  Users,
} from "lucide-react";
import morningHeroImg from "../assets/images/yoga_class_morning_1798465997288.jpg";
import { ApiError, apiRequest } from "../lib/api";
import {
  durationMinutes,
  formatDate,
  formatDateTime,
  formatInitials,
  formatRubles,
  formatTime,
  ROLE_LABELS,
} from "../lib/format";
import type {
  MaxBotConfig,
  Membership,
  PaymentSchedule,
  PortalBooking,
  StudentAvailableSchedule,
  StudentChatReply,
  StudentLibraryItem,
  StudentReminder,
  SubscriptionPlan,
  User,
} from "../types";
import { PaymentScheduleModal, PaymentStatusButton } from "../components/PaymentStatus";
import { StudentMaxBot } from "../components/StudentMaxBot";
import { MaxConnection } from "../components/MaxConnection";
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
} from "../components/ui";

type PortalTab = "overview" | "schedule" | "payments" | "library" | "max";

export function StudentPortalPage({
  user,
  studio,
  memberships,
  dark,
  onToggleTheme,
  onSwitchStudio,
  onManageStudios,
  onLogout,
  topBarAction,
}: {
  user: User;
  studio: Membership;
  memberships: Membership[];
  dark: boolean;
  onToggleTheme: () => void;
  onSwitchStudio: (orgId: string) => void;
  onManageStudios: () => void;
  onLogout: () => void;
  topBarAction?: React.ReactNode;
}) {
  const orgId = studio.organization_id;

  const [tab, setTab] = useState<PortalTab>("overview");
  const [scheduleFilter, setScheduleFilter] = useState<"all" | "group" | "individual">("all");

  const [bookings, setBookings] = useState<PortalBooking[]>([]);
  const [recent, setRecent] = useState<PortalBooking[]>([]);
  const [availableSchedules, setAvailableSchedules] = useState<StudentAvailableSchedule[]>([]);
  const [reminders, setReminders] = useState<StudentReminder[]>([]);
  const [paymentSchedules, setPaymentSchedules] = useState<PaymentSchedule[]>([]);
  const [subscriptions, setSubscriptions] = useState<SubscriptionPlan[]>([]);
  const [libraryItems, setLibraryItems] = useState<StudentLibraryItem[]>([]);
  const [libraryTopics, setLibraryTopics] = useState<string[]>([]);
  const [botConfig, setBotConfig] = useState<MaxBotConfig | null>(null);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);

  // Subscription dropdown selection
  const [selectedPlanId, setSelectedPlanId] = useState("");
  const [subBusy, setSubBusy] = useState(false);

  // Payment modals
  const [activeSchedule, setActiveSchedule] = useState<PaymentSchedule | null>(null);
  const [payBookingTarget, setPayBookingTarget] = useState<PortalBooking | null>(null);
  const [payScheduleTarget, setPayScheduleTarget] = useState<PaymentSchedule | null>(null);
  const [payRubles, setPayRubles] = useState("1400");
  const [payNote, setPayNote] = useState("");
  const [paySubmitting, setPaySubmitting] = useState(false);
  const [payError, setPayError] = useState("");

  // Library & chatbot state
  const [librarySearch, setLibrarySearch] = useState("");
  const [expandedSourceId, setExpandedSourceId] = useState<string | null>(null);
  const [question, setQuestion] = useState("");
  const [selectedTopic, setSelectedTopic] = useState("");
  const [asking, setAsking] = useState(false);
  const [chatError, setChatError] = useState("");
  const [chatHistory, setChatHistory] = useState<Array<{ question: string; reply: StudentChatReply }>>([]);

  const loadPortal = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [data, ps, subs, lib, mcfg] = await Promise.all([
        apiRequest<{
          bookings: PortalBooking[];
          recent: PortalBooking[];
          available_schedules?: StudentAvailableSchedule[];
          reminders?: StudentReminder[];
        }>("/student/portal", { orgId }),
        apiRequest<PaymentSchedule[]>("/student/payment-schedules", { orgId }).catch(() => []),
        apiRequest<SubscriptionPlan[]>("/student/subscriptions", { orgId }).catch(() => []),
        apiRequest<{ sources: StudentLibraryItem[]; topics: string[] }>("/student/library", {
          orgId,
        }).catch(() => ({ sources: [], topics: [] })),
        apiRequest<MaxBotConfig>("/student/max-bot-config", { orgId }).catch(() => null),
      ]);
      setBookings(data.bookings || []);
      setRecent(data.recent || []);
      setAvailableSchedules(data.available_schedules || []);
      setReminders(data.reminders || []);
      setPaymentSchedules(ps);
      setSubscriptions(subs);
      setLibraryItems(lib.sources || []);
      setLibraryTopics(lib.topics || []);
      setBotConfig(mcfg);
      if (subs.length > 0) {
        setSelectedPlanId((prev) => prev || subs[0].id);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Не удалось загрузить кабинет ученика.");
    } finally {
      setLoading(false);
    }
  }, [orgId]);

  useEffect(() => {
    void loadPortal();
  }, [loadPortal]);

  const handleConfirmVisit = async (bookingId: string) => {
    setBusyId(bookingId);
    setNotice("");
    setError("");
    try {
      await apiRequest<{ confirmed_at: string }>(
        `/student/bookings/${bookingId}/confirm`,
        { method: "POST", orgId },
      );
      setNotice("Посещение подтверждено — будем рады видеть вас в зале.");
      await loadPortal();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Не удалось подтвердить участие.");
    } finally {
      setBusyId(null);
    }
  };

  const handleBookSchedule = async (scheduleId: string) => {
    setBusyId(scheduleId);
    setNotice("");
    setError("");
    try {
      const res = await apiRequest<{ status: string }>(`/student/schedules/${scheduleId}/book`, {
        method: "POST",
        orgId,
      });
      setNotice(
        res.status === "waitlisted"
          ? "Вы добавлены в лист ожидания."
          : "Вы записаны на занятие. Не забудьте подтвердить посещение перед началом.",
      );
      await loadPortal();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Не удалось записаться на занятие.");
    } finally {
      setBusyId(null);
    }
  };

  const handleCancelBooking = async (bookingId: string) => {
    setBusyId(bookingId);
    setNotice("");
    setError("");
    try {
      await apiRequest(`/student/bookings/${bookingId}/cancel`, {
        method: "POST",
        orgId,
      });
      setNotice("Запись отменена.");
      await loadPortal();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Не удалось отменить запись.");
    } finally {
      setBusyId(null);
    }
  };

  const handleSelectSubscription = async (planId: string) => {
    if (!planId) return;
    setSubBusy(true);
    setNotice("");
    setError("");
    try {
      const created = await apiRequest<PaymentSchedule>("/student/subscriptions/select", {
        method: "POST",
        orgId,
        body: { subscription_plan_id: planId },
      });
      setNotice(`Абонемент «${created.title}» добавлен в ваш график платежей.`);
      await loadPortal();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Не удалось оформить абонемент.");
      throw err;
    } finally {
      setSubBusy(false);
    }
  };

  const openReportBookingPayment = (b: PortalBooking) => {
    setPayScheduleTarget(null);
    setPayBookingTarget(b);
    setPayRubles(b.payment ? String(b.payment.amount_minor / 100) : "1400");
    setPayNote("");
    setPayError("");
  };

  const openReportSchedulePayment = (ps: PaymentSchedule) => {
    setPayBookingTarget(null);
    setPayScheduleTarget(ps);
    const defaultAmount = ps.debt_minor > 0 ? ps.debt_minor : ps.net_amount_minor;
    setPayRubles(String(Math.round(defaultAmount / 100)));
    setPayNote("");
    setPayError("");
  };

  const handleSubmitPaymentReport = async (e: React.FormEvent) => {
    e.preventDefault();
    setPayError("");
    const parsed = Number(payRubles.replace(",", ".").trim());
    if (!Number.isFinite(parsed) || parsed <= 0) {
      setPayError("Введите корректную сумму в рублях.");
      return;
    }
    setPaySubmitting(true);
    try {
      if (payBookingTarget) {
        await apiRequest(`/student/bookings/${payBookingTarget.id}/payment`, {
          method: "PUT",
          orgId,
          body: { amount_minor: Math.round(parsed * 100) },
        });
        setPayBookingTarget(null);
      } else if (payScheduleTarget) {
        await apiRequest(`/student/payment-schedules/${payScheduleTarget.id}/report-payment`, {
          method: "POST",
          orgId,
          body: { amount_minor: Math.round(parsed * 100), note: payNote.trim() },
        });
        setPayScheduleTarget(null);
      }
      setNotice("Сообщение об оплате сохранено и передано администратору на проверку.");
      await loadPortal();
    } catch (err) {
      setPayError(err instanceof ApiError ? err.message : "Не удалось отправить оплату.");
    } finally {
      setPaySubmitting(false);
    }
  };

  const handleAsk = async (qOverride?: string, topicOverride?: string) => {
    const q = (qOverride ?? question).trim();
    const topic = (topicOverride ?? selectedTopic).trim();
    if (!q && !topic) return;
    setAsking(true);
    setChatError("");
    try {
      const reply = await apiRequest<StudentChatReply>("/student/chat", {
        method: "POST",
        orgId,
        body: { question: q || topic, topic },
      });
      setChatHistory((prev) => [{ question: topic ? `[${topic}] ${q || "материалы по теме"}` : q, reply }, ...prev]);
      if (!qOverride) setQuestion("");
    } catch (err) {
      setChatError(err instanceof ApiError ? err.message : "Не удалось получить ответ.");
    } finally {
      setAsking(false);
    }
  };

  const filteredSchedules = useMemo(
    () =>
      availableSchedules.filter(
        (s) => scheduleFilter === "all" || s.format === scheduleFilter,
      ),
    [availableSchedules, scheduleFilter],
  );

  const filteredLibrary = useMemo(() => {
    const q = librarySearch.trim().toLowerCase();
    if (!q) return libraryItems;
    return libraryItems.filter((item) =>
      `${item.title} ${item.content}`.toLowerCase().includes(q),
    );
  }, [libraryItems, librarySearch]);

  const totalPaidMinor = paymentSchedules.reduce((s, p) => s + p.paid_amount_minor, 0);
  const totalDebtMinor = paymentSchedules.reduce((s, p) => s + p.debt_minor, 0);
  const selectedPlan = subscriptions.find((p) => p.id === selectedPlanId) || null;
  const firstName = user.full_name.split(" ")[0];

  return (
    <div className="min-h-screen bg-canvas text-ink">
      <header className="sticky top-0 z-20 border-b border-line bg-canvas/95 backdrop-blur-sm">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
          <div className="flex items-center gap-3 min-w-0">
            <span className="grid h-7 w-7 shrink-0 place-items-center rounded-md bg-accent text-white">
              <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round">
                <path d="M12 4.5c3.2 4.4 5 7.4 5 10a5 5 0 0 1-10 0c0-2.6 1.8-5.6 5-10Z" />
                <path d="M12 9.5v9.5" strokeLinecap="round" opacity="0.65" />
              </svg>
            </span>
            <span className="font-serif text-[21px] font-semibold tracking-tight leading-none whitespace-nowrap">
              YogaOS
            </span>
            <span className="hidden sm:inline text-ink-subtle" aria-hidden="true">·</span>
            {memberships.length > 1 ? (
              <select
                value={studio.organization_id}
                onChange={(e) => onSwitchStudio(e.target.value)}
                aria-label="Выбрать студию"
                className="h-8 rounded-md border border-line bg-surface px-2.5 text-xs font-medium text-ink"
              >
                {memberships.map((m) => (
                  <option key={m.organization_id} value={m.organization_id}>
                    {m.name} ({ROLE_LABELS[m.role]})
                  </option>
                ))}
              </select>
            ) : (
              <span className="hidden sm:inline truncate text-sm text-ink-muted">{studio.name}</span>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {topBarAction}
            <Button variant="ghost" size="sm" onClick={onManageStudios} className="hidden sm:inline-flex">
              <Plus className="h-3.5 w-3.5" />
              Код студии
            </Button>
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label="Переключить тему"
              className="grid h-9 w-9 place-items-center rounded-lg border border-line bg-surface text-ink-muted hover:text-ink cursor-pointer"
            >
              {dark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
            <span className="hidden sm:grid h-8 w-8 place-items-center rounded-full bg-surface-subtle border border-line text-[11px] font-semibold text-ink">
              {formatInitials(user.full_name)}
            </span>
            <button
              type="button"
              onClick={onLogout}
              aria-label="Выйти"
              title="Выйти"
              className="grid h-9 w-9 place-items-center rounded-lg border border-line bg-surface text-ink-muted hover:text-ink cursor-pointer"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6 space-y-6">
        {/* Editorial greeting + tabs */}
        <section className="relative overflow-hidden rounded-2xl border border-line bg-surface grid sm:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
          <div className="p-6 sm:p-8 flex flex-col justify-center gap-2">
            <p className="text-xs font-medium text-ink-muted">{studio.name} · Кабинет ученика и MAX-бот</p>
            <h1 className="font-serif text-3xl sm:text-4xl font-semibold tracking-tight text-ink leading-[1.08]">
              Здравствуйте, {firstName}
            </h1>
            <p className="max-w-lg text-sm text-ink-muted">
              Групповые и индивидуальные практики, напоминания, выбор абонемента, оплаты и поиск материалов студии по теме занятий.
            </p>
          </div>
          <div className="relative min-h-[150px] sm:min-h-[175px] overflow-hidden bg-surface-subtle">
            <img
              src={morningHeroImg}
              alt="Зал студии йоги с пробковыми ковриками и блоками"
              className="h-full w-full object-cover"
            />
          </div>
        </section>

        {/* Primary navigation tabs */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <SegmentedTabs
            value={tab}
            onChange={(v) => setTab(v as PortalTab)}
            ariaLabel="Разделы кабинета ученика"
            options={[
              { value: "overview", label: `Обзор${reminders.length ? ` (${reminders.length})` : ""}` },
              { value: "schedule", label: "Расписание" },
              { value: "payments", label: "Платежи и абонемент" },
              { value: "library", label: "Библиотека и чат-бот" },
              { value: "max", label: "MAX-бот" },
            ]}
          />
        </div>

        {notice ? (
          <div className="rounded-lg border border-line bg-accent-soft/60 px-4 py-3 text-sm font-medium text-accent-ink flex items-center justify-between gap-2">
            <span>{notice}</span>
            <button type="button" onClick={() => setNotice("")} className="text-xs underline cursor-pointer">
              Скрыть
            </button>
          </div>
        ) : null}
        {error ? <ErrorBanner message={error} onRetry={loadPortal} /> : null}

        {/* TAB 1: OVERVIEW & REMINDERS */}
        {tab === "overview" ? (
          <div className="space-y-6">
            {/* Flat KPI strip */}
            <div className="grid grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-line rounded-xl border border-line bg-surface overflow-hidden">
              <div className="p-4 sm:p-5">
                <p className="text-xs text-ink-muted">Ближайшие записи</p>
                <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-ink">{bookings.length}</p>
              </div>
              <div className="p-4 sm:p-5">
                <p className="text-xs text-ink-muted">Напоминания</p>
                <p className={`mt-1 font-mono text-2xl font-semibold tabular-nums ${reminders.length > 0 ? "text-amber-600 dark:text-amber-400" : "text-ink"}`}>
                  {reminders.length}
                </p>
              </div>
              <div className="p-4 sm:p-5">
                <p className="text-xs text-ink-muted">Оплачено</p>
                <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
                  {formatRubles(totalPaidMinor)}
                </p>
              </div>
              <div className="p-4 sm:p-5">
                <p className="text-xs text-ink-muted">К оплате</p>
                <p className={`mt-1 font-mono text-2xl font-semibold tabular-nums ${totalDebtMinor > 0 ? "text-red-600 dark:text-red-400" : "text-ink"}`}>
                  {formatRubles(totalDebtMinor)}
                </p>
              </div>
            </div>

            <div className="grid gap-6 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] items-start">
              {/* Reminders feed */}
              <section className="rounded-xl border border-line bg-surface overflow-hidden">
                <div className="border-b border-line px-5 py-3.5 flex items-center justify-between">
                  <h2 className="text-sm font-semibold text-ink flex items-center gap-2">
                    <Bell className="h-4 w-4 text-accent-ink" />
                    Напоминания посещений и платежей
                  </h2>
                  <span className="font-mono text-xs tabular-nums text-ink-subtle">{reminders.length}</span>
                </div>
                {loading ? (
                  <SkeletonRows count={3} />
                ) : reminders.length === 0 ? (
                  <p className="p-5 text-sm text-ink-muted">
                    Срочных напоминаний нет — все ближайшие занятия и платежи подтверждены.
                  </p>
                ) : (
                  <div className="divide-y divide-line">
                    {reminders.map((r) => (
                      <div key={r.id} className="p-4 sm:px-5 flex flex-wrap items-center justify-between gap-3">
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex items-center gap-2">
                            <span
                              className={`h-2 w-2 rounded-full shrink-0 ${
                                r.urgency === "high"
                                  ? "bg-red-500"
                                  : r.urgency === "medium"
                                    ? "bg-amber-500"
                                    : "bg-emerald-500"
                              }`}
                            />
                            <p className="text-sm font-medium text-ink truncate">{r.title}</p>
                          </div>
                          <p className="text-xs text-ink-muted font-mono tabular-nums pl-4">
                            {formatDateTime(r.due_at)} · {r.subtitle}
                            {r.amount_minor ? ` · ${formatRubles(r.amount_minor)}` : ""}
                          </p>
                        </div>
                        <div className="pl-4 sm:pl-0">
                          {r.kind === "visit" && r.booking_id ? (
                            <Button
                              size="sm"
                              variant="primary"
                              loading={busyId === r.booking_id}
                              onClick={() => void handleConfirmVisit(r.booking_id!)}
                            >
                              <Check className="h-3.5 w-3.5" />
                              Подтвердить
                            </Button>
                          ) : r.kind === "payment" && r.payment_schedule_id ? (
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() => {
                                const ps = paymentSchedules.find((p) => p.id === r.payment_schedule_id);
                                if (ps) openReportSchedulePayment(ps);
                              }}
                            >
                              <CreditCard className="h-3.5 w-3.5" />
                              Оплатить
                            </Button>
                          ) : r.kind === "payment" && r.booking_id ? (
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() => {
                                const bk = bookings.find((b) => b.id === r.booking_id);
                                if (bk) openReportBookingPayment(bk);
                              }}
                            >
                              <CreditCard className="h-3.5 w-3.5" />
                              Оплатить
                            </Button>
                          ) : null}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* Quick subscription dropdown card + MAX-bot shortcut */}
              <div className="space-y-6">
                <section className="rounded-xl border border-line bg-surface p-5 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-sm font-semibold text-ink flex items-center gap-2">
                      <Ticket className="h-4 w-4 text-accent-ink" />
                      Выбор абонемента
                    </h2>
                    <button
                      type="button"
                      onClick={() => setTab("payments")}
                      className="text-xs text-accent-ink hover:underline cursor-pointer"
                    >
                      Все платежи
                    </button>
                  </div>
                  {subscriptions.length === 0 ? (
                    <p className="text-xs text-ink-muted">Активные абонементы пока не опубликованы.</p>
                  ) : (
                    <>
                      <Select
                        value={selectedPlanId}
                        onChange={(e) => setSelectedPlanId(e.target.value)}
                        aria-label="Выбор абонемента"
                      >
                        {subscriptions.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.title} · {formatRubles(p.price_minor)}
                          </option>
                        ))}
                      </Select>
                      {selectedPlan ? (
                        <div className="rounded-lg border border-line bg-canvas/50 p-3 text-xs space-y-1">
                          <p className="text-ink leading-relaxed">{selectedPlan.description}</p>
                          <p className="text-ink-muted font-mono tabular-nums">
                            {selectedPlan.sessions_count} занятий · {selectedPlan.duration_days} дней ·{" "}
                            {selectedPlan.instructor_name}
                            {selectedPlan.room ? ` · ${selectedPlan.room}` : ""}
                          </p>
                        </div>
                      ) : null}
                      <Button
                        variant="primary"
                        size="sm"
                        loading={subBusy}
                        onClick={() => void handleSelectSubscription(selectedPlanId)}
                      >
                        <Ticket className="h-3.5 w-3.5" />
                        Выбрать абонемент
                      </Button>
                    </>
                  )}
                </section>

                <section className="rounded-xl border border-line bg-surface p-5 space-y-3">
                  <h2 className="text-sm font-semibold text-ink flex items-center gap-2">
                    <MessageSquare className="h-4 w-4 text-accent-ink" />
                    MAX-бот и библиотека
                  </h2>
                  <p className="text-xs text-ink-muted leading-relaxed">
                    Открывайте обучающие материалы по теме вашего урока, подтверждайте визиты и оплату в один клик.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <Button variant="secondary" size="sm" onClick={() => setTab("max")}>
                      Открыть MAX-бот
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => setTab("library")}>
                      Поиск по библиотеке
                    </Button>
                  </div>
                </section>
              </div>
            </div>
          </div>
        ) : null}

        {/* TAB 2: SCHEDULE (GROUP / INDIVIDUAL) */}
        {tab === "schedule" ? (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold text-ink">Расписание студии</h2>
                <p className="text-xs text-ink-muted">
                  Фильтр по формату: групповые и индивидуальные практики. Запись и подтверждение участия.
                </p>
              </div>
              <SegmentedTabs
                value={scheduleFilter}
                onChange={setScheduleFilter}
                ariaLabel="Формат занятий"
                options={[
                  { value: "all", label: `Все (${availableSchedules.length})` },
                  {
                    value: "group",
                    label: `Групповые (${availableSchedules.filter((s) => s.format === "group").length})`,
                  },
                  {
                    value: "individual",
                    label: `Индивидуальные (${availableSchedules.filter((s) => s.format === "individual").length})`,
                  },
                ]}
              />
            </div>

            <section className="rounded-xl border border-line bg-surface overflow-hidden">
              {loading ? (
                <SkeletonRows count={4} />
              ) : filteredSchedules.length === 0 ? (
                <EmptyState
                  title="Нет занятий в этом формате"
                  description="Переключите фильтр, чтобы увидеть все доступные практики студии."
                />
              ) : (
                <div className="divide-y divide-line">
                  {filteredSchedules.map((s) => {
                    const isBooked = Boolean(s.my_booking_id);
                    const isConfirmed = Boolean(s.my_confirmed_at);
                    return (
                      <div
                        key={s.id}
                        className="p-4 sm:px-6 flex flex-wrap items-center justify-between gap-4 hover:bg-surface-subtle/40"
                      >
                        <div className="flex items-start gap-4 min-w-0 flex-1">
                          <div className="w-[96px] shrink-0">
                            <p className="font-mono text-sm font-semibold tabular-nums text-ink">
                              {formatTime(s.starts_at, s.timezone)}
                            </p>
                            <p className="text-[11px] text-ink-muted">
                              {formatDate(s.starts_at, { weekday: "short", day: "numeric", month: "short" }, s.timezone)}
                            </p>
                            <p className="font-mono text-[11px] tabular-nums text-ink-subtle">
                              {durationMinutes(s.starts_at, s.ends_at)} мин
                            </p>
                          </div>
                          <div className="min-w-0 space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <p className="text-sm font-semibold text-ink">{s.title}</p>
                              <span className="inline-flex items-center gap-1 text-[11px] text-ink-muted">
                                {s.format === "individual" ? (
                                  <>
                                    <UserIcon className="h-3 w-3" />
                                    Индивидуальное
                                  </>
                                ) : (
                                  <>
                                    <Users className="h-3 w-3" />
                                    Групповое
                                  </>
                                )}
                              </span>
                            </div>
                            <p className="text-xs text-ink-muted">
                              {s.instructor_name} · {s.room} ·{" "}
                              <span className="font-mono tabular-nums">
                                {s.available_places} свободных мест · {s.confirmed}/{s.capacity} мест
                              </span>
                              {s.waitlisted > 0 ? ` · очередь ${s.waitlisted}` : ""}
                            </p>
                            {s.objective ? (
                              <p className="text-xs text-ink-subtle line-clamp-1">{s.objective}</p>
                            ) : null}
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => {
                              setSelectedTopic(s.title);
                              setTab("library");
                              void handleAsk(`Материалы по теме ${s.title}`, s.title);
                            }}
                          >
                            <BookOpen className="h-3.5 w-3.5" />
                            Материалы
                          </Button>

                          {!isBooked ? (
                            <Button
                              size="sm"
                              variant="primary"
                              loading={busyId === s.id}
                              onClick={() => void handleBookSchedule(s.id)}
                            >
                              {s.confirmed < s.capacity ? "Записаться" : "В лист ожидания"}
                            </Button>
                          ) : s.my_booking_status === "waitlisted" ? (
                            <Button
                              size="sm"
                              variant="secondary"
                              loading={busyId === s.my_booking_id}
                              onClick={() => void handleCancelBooking(s.my_booking_id!)}
                            >
                              В очереди · Отменить
                            </Button>
                          ) : (
                            <>
                              {!isConfirmed ? (
                                <Button
                                  size="sm"
                                  variant="primary"
                                  loading={busyId === s.my_booking_id}
                                  onClick={() => void handleConfirmVisit(s.my_booking_id!)}
                                >
                                  <Check className="h-3.5 w-3.5" />
                                  Подтвердить
                                </Button>
                              ) : (
                                <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400 px-2">
                                  <Check className="h-3.5 w-3.5" />
                                  Подтверждено
                                </span>
                              )}
                              <Button
                                size="sm"
                                variant="ghost"
                                loading={busyId === s.my_booking_id}
                                onClick={() => void handleCancelBooking(s.my_booking_id!)}
                              >
                                Отменить
                              </Button>
                            </>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        ) : null}

        {/* TAB 3: PAYMENTS & SUBSCRIPTION DROPDOWN */}
        {tab === "payments" ? (
          <div className="space-y-6">
            {/* Subscription dropdown selector card */}
            <section className="rounded-xl border border-line bg-surface p-5 sm:p-6 space-y-4">
              <div>
                <h2 className="text-base font-semibold text-ink flex items-center gap-2">
                  <Ticket className="h-4 w-4 text-accent-ink" />
                  Выбор абонемента
                </h2>
                <p className="mt-0.5 text-xs text-ink-muted">
                  Выберите подходящую программу из выпадающего списка — она сразу появится в вашем графике платежей.
                </p>
              </div>
              {subscriptions.length === 0 ? (
                <p className="text-xs text-ink-muted">В студии пока нет активных абонементов.</p>
              ) : (
                <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_auto] items-end">
                  <Field label="Абонемент">
                    <Select
                      value={selectedPlanId}
                      onChange={(e) => setSelectedPlanId(e.target.value)}
                    >
                      {subscriptions.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.title} — {formatRubles(p.price_minor)} ({p.instructor_name}
                          {p.room ? `, ${p.room}` : ""})
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Button
                    variant="primary"
                    loading={subBusy}
                    onClick={() => void handleSelectSubscription(selectedPlanId)}
                  >
                    <Ticket className="h-4 w-4" />
                    Оформить абонемент
                  </Button>
                </div>
              )}
              {selectedPlan ? (
                <div className="rounded-lg border border-line bg-canvas/50 p-4 flex flex-wrap items-start justify-between gap-4 text-xs">
                  <div className="space-y-1 max-w-2xl">
                    <p className="font-semibold text-ink">{selectedPlan.title}</p>
                    <p className="text-ink-muted leading-relaxed">{selectedPlan.description}</p>
                    <p className="text-ink-subtle">
                      Преподаватель: {selectedPlan.instructor_name}
                      {selectedPlan.room ? ` · Зал: ${selectedPlan.room}` : ""} · Срок действия: {selectedPlan.duration_days} дней
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="font-mono text-lg font-semibold tabular-nums text-ink">
                      {formatRubles(selectedPlan.price_minor)}
                    </p>
                    <p className="font-mono text-[11px] tabular-nums text-ink-subtle">
                      {selectedPlan.sessions_count} занятий
                    </p>
                  </div>
                </div>
              ) : null}
            </section>

            {/* Personal Payment Schedules */}
            <section className="rounded-xl border border-line bg-surface overflow-hidden">
              <div className="border-b border-line px-5 py-3.5 flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-ink">Мои платежи и графики</h2>
                <div className="flex items-center gap-4 text-xs font-mono tabular-nums">
                  <span className="text-emerald-600 dark:text-emerald-400">
                    Оплачено: {formatRubles(totalPaidMinor)}
                  </span>
                  <span className={totalDebtMinor > 0 ? "text-red-600 dark:text-red-400" : "text-ink-muted"}>
                    Долг: {formatRubles(totalDebtMinor)}
                  </span>
                </div>
              </div>
              {paymentSchedules.length === 0 ? (
                <p className="p-6 text-sm text-ink-muted">
                  Пока нет назначенных графиков платежей. Выберите абонемент выше.
                </p>
              ) : (
                <div className="divide-y divide-line">
                  {paymentSchedules.map((ps) => (
                    <div key={ps.id} className="p-4 sm:px-6 flex flex-wrap items-center justify-between gap-4">
                      <div className="min-w-0 space-y-1">
                        <p className="text-sm font-semibold text-ink">{ps.title}</p>
                        <p className="text-xs text-ink-muted font-mono tabular-nums">
                          Оплачено {formatRubles(ps.paid_amount_minor)} из {formatRubles(ps.net_amount_minor)}
                          {ps.discount_minor > 0 ? ` · скидка ${formatRubles(ps.discount_minor)}` : ""}
                          {ps.due_date ? ` · срок ${formatDate(ps.due_date)}` : ""}
                        </p>
                        {ps.notes ? (
                          <p className="text-xs text-ink-subtle whitespace-pre-wrap">{ps.notes}</p>
                        ) : null}
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {ps.debt_minor > 0 ? (
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => openReportSchedulePayment(ps)}
                          >
                            <CreditCard className="h-3.5 w-3.5" />
                            Подтвердить оплату
                          </Button>
                        ) : null}
                        <PaymentStatusButton
                          schedule={ps}
                          showLabel
                          onClick={() => setActiveSchedule(ps)}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Booking payments & recent history */}
            <section className="rounded-xl border border-line bg-surface overflow-hidden">
              <div className="border-b border-line px-5 py-3.5">
                <h2 className="text-sm font-semibold text-ink">Оплаты по занятиям</h2>
              </div>
              {bookings.length === 0 && recent.length === 0 ? (
                <p className="p-5 text-xs text-ink-muted">Нет записей с историей оплат.</p>
              ) : (
                <div className="divide-y divide-line">
                  {[...bookings, ...recent].map((b) => {
                    const paid = b.payment?.status === "paid";
                    const reported = b.payment?.status === "reported";
                    return (
                      <div key={b.id} className="p-4 sm:px-6 flex flex-wrap items-center justify-between gap-3 text-xs">
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-ink">{b.title}</p>
                          <p className="text-ink-muted font-mono tabular-nums">
                            {formatDateTime(b.starts_at, b.timezone)} · {b.room}
                          </p>
                        </div>
                        <div className="flex items-center gap-3">
                          {paid ? (
                            <span className="font-mono tabular-nums text-emerald-600 dark:text-emerald-400 font-medium">
                              Оплачено · {formatRubles(b.payment!.amount_minor)}
                            </span>
                          ) : reported ? (
                            <span className="font-mono tabular-nums text-amber-600 dark:text-amber-400">
                              На проверке · {formatRubles(b.payment!.amount_minor)}
                            </span>
                          ) : (
                            <span className="text-ink-subtle">Оплата не отмечена</span>
                          )}
                          {!paid && b.status === "confirmed" ? (
                            <Button size="sm" variant="secondary" onClick={() => openReportBookingPayment(b)}>
                              {reported ? "Изменить" : "Сообщить об оплате"}
                            </Button>
                          ) : null}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        ) : null}

        {/* TAB 4: LIBRARY & CHATBOT */}
        {tab === "library" ? (
          <div className="grid gap-6 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] items-start">
            {/* Chatbot searching studio library by class topic */}
            <section className="rounded-xl border border-line bg-surface p-5 sm:p-6 space-y-4">
              <div>
                <h2 className="text-base font-semibold text-ink flex items-center gap-2">
                  <MessageSquare className="h-4 w-4 text-accent-ink" />
                  Чат-бот студии
                </h2>
                <p className="mt-1 text-xs text-ink-muted">
                  Поиск ответов и обучающих материалов по теме ваших занятий (только одобренные студией источники).
                </p>
              </div>

              {libraryTopics.length > 0 ? (
                <div className="space-y-1.5">
                  <p className="text-[11px] font-medium text-ink-subtle">Быстрый выбор темы занятия:</p>
                  <div className="flex flex-wrap gap-1.5">
                    {libraryTopics.map((t) => (
                      <button
                        key={t}
                        type="button"
                        onClick={() => {
                          setSelectedTopic(t);
                          void handleAsk(`материалы по теме ${t}`, t);
                        }}
                        className={`rounded-lg border px-2.5 py-1 text-xs cursor-pointer transition-colors ${
                          selectedTopic === t
                            ? "border-accent bg-accent-soft text-accent-ink font-medium"
                            : "border-line bg-canvas text-ink-muted hover:text-ink"
                        }`}
                      >
                        {t}
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}

              <form
                className="flex gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleAsk();
                }}
              >
                <Input
                  value={question}
                  onChange={(e) => setQuestion(e.target.value)}
                  placeholder="Например: как выполнять дыхание или подготовиться к уроку?"
                />
                <Button type="submit" variant="primary" loading={asking} aria-label="Отправить">
                  <Send className="h-4 w-4" />
                </Button>
              </form>

              {chatError ? <ErrorBanner message={chatError} /> : null}

              {chatHistory.length === 0 ? (
                <p className="text-xs text-ink-subtle border-t border-line pt-4">
                  Выберите тему занятия выше или задайте свой вопрос — бот подберёт фрагменты из библиотеки студии.
                </p>
              ) : (
                <div className="space-y-4 border-t border-line pt-4 max-h-[480px] overflow-y-auto">
                  {chatHistory.map((item, idx) => (
                    <div key={idx} className="space-y-2">
                      <p className="text-sm font-semibold text-ink">{item.question}</p>
                      <p className="text-xs text-ink-muted whitespace-pre-wrap">{item.reply.answer}</p>
                      {item.reply.quotes.map((q) => (
                        <div key={q.chunk_id} className="rounded-lg border border-line bg-canvas/60 p-3 space-y-1">
                          <p className="text-xs font-semibold text-accent-ink">{q.title}</p>
                          <p className="text-xs leading-relaxed text-ink whitespace-pre-wrap">{q.text}</p>
                        </div>
                      ))}
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Browseable approved library */}
            <section className="rounded-xl border border-line bg-surface overflow-hidden">
              <div className="border-b border-line p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-semibold text-ink flex items-center gap-2">
                    <BookOpen className="h-4 w-4 text-accent-ink" />
                    Обучающие материалы
                  </h2>
                  <span className="font-mono text-xs tabular-nums text-ink-subtle">
                    {filteredLibrary.length}
                  </span>
                </div>
                <div className="relative">
                  <Search className="h-4 w-4 text-ink-subtle absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={librarySearch}
                    onChange={(e) => setLibrarySearch(e.target.value)}
                    placeholder="Поиск по библиотеке…"
                    className="w-full h-9 rounded-lg border border-line bg-canvas pl-9 pr-3 text-xs text-ink placeholder:text-ink-subtle focus:outline-none focus:border-accent"
                  />
                </div>
              </div>
              {filteredLibrary.length === 0 ? (
                <p className="p-5 text-xs text-ink-muted">По вашему запросу материалы не найдены.</p>
              ) : (
                <div className="divide-y divide-line">
                  {filteredLibrary.map((src) => {
                    const expanded = expandedSourceId === src.id;
                    return (
                      <div key={src.id} className="p-4 space-y-2">
                        <button
                          type="button"
                          onClick={() => setExpandedSourceId(expanded ? null : src.id)}
                          className="w-full text-left cursor-pointer space-y-1"
                        >
                          <p className="text-sm font-semibold text-ink hover:text-accent-ink transition-colors">
                            {src.title}
                          </p>
                          <p className="text-xs text-ink-muted leading-relaxed whitespace-pre-wrap">
                            {expanded ? src.content : `${src.excerpt}${src.content.length > src.excerpt.length ? "…" : ""}`}
                          </p>
                        </button>
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="text-ink-subtle font-mono">{formatDate(src.created_at)}</span>
                          <button
                            type="button"
                            onClick={() => setExpandedSourceId(expanded ? null : src.id)}
                            className="text-accent-ink hover:underline cursor-pointer"
                          >
                            {expanded ? "Свернуть" : "Читать полностью"}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        ) : null}

        {/* TAB 5: INTERACTIVE MAX-BOT */}
        {tab === "max" ? (
          <div className="space-y-4">
          <MaxConnection key={orgId} orgId={orgId} student />
          <StudentMaxBot
            orgId={orgId}
            studioName={studio.name}
            studentFirstName={firstName}
            schedules={availableSchedules}
            reminders={reminders}
            subscriptions={subscriptions}
            paymentSchedules={paymentSchedules}
            libraryTopics={libraryTopics}
            botConfig={botConfig}
            onConfirmVisit={handleConfirmVisit}
            onBookSchedule={handleBookSchedule}
            onReportPaymentSchedule={openReportSchedulePayment}
            onSelectSubscription={handleSelectSubscription}
            onOpenScheduleTab={(fmt) => {
              setScheduleFilter(fmt);
              setTab("schedule");
            }}
          />
          </div>
        ) : null}
      </main>

      {/* Report payment modal (works for both bookings and subscription payment schedules) */}
      <Modal
        open={Boolean(payBookingTarget || payScheduleTarget)}
        title="Подтвердить / сообщить об оплате"
        description={
          payBookingTarget
            ? `${payBookingTarget.title} · ${formatDateTime(payBookingTarget.starts_at, payBookingTarget.timezone)}`
            : payScheduleTarget
              ? payScheduleTarget.title
              : undefined
        }
        onClose={() => {
          setPayBookingTarget(null);
          setPayScheduleTarget(null);
        }}
      >
        <form className="grid gap-4" onSubmit={handleSubmitPaymentReport}>
          <Field label="Сумма перевода, ₽" hint="После отправки администратор проверит поступление и обновит баланс.">
            <Input
              type="number"
              min={1}
              step="1"
              value={payRubles}
              onChange={(e) => setPayRubles(e.target.value)}
              className="font-mono tabular-nums"
              required
            />
          </Field>
          {payScheduleTarget ? (
            <Field label="Комментарий (необязательно)">
              <Input
                value={payNote}
                onChange={(e) => setPayNote(e.target.value)}
                placeholder="Например: перевод по СБП"
              />
            </Field>
          ) : null}
          {payError ? <ErrorBanner message={payError} /> : null}
          <div className="flex justify-end gap-2 pt-2">
            <Button
              variant="secondary"
              onClick={() => {
                setPayBookingTarget(null);
                setPayScheduleTarget(null);
              }}
            >
              Отмена
            </Button>
            <Button type="submit" variant="primary" loading={paySubmitting}>
              Отправить
            </Button>
          </div>
        </form>
      </Modal>

      <PaymentScheduleModal
        open={Boolean(activeSchedule)}
        schedule={activeSchedule}
        orgId={orgId}
        canEdit={false}
        onClose={() => setActiveSchedule(null)}
      />
    </div>
  );
}
