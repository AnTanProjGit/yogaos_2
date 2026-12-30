import React, { useEffect, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Columns3,
  Plus,
  ShieldAlert,
  UserPlus,
  X,
} from "lucide-react";
import { apiRequest } from "../lib/api";
import {
  addDaysIso,
  durationMinutes,
  formatDate,
  formatDateTime,
  formatRubles,
  formatTime,
  INTENSITY_LABELS,
  isAdminRole,
  isStaffRole,
  KIND_LABELS,
  LEVEL_LABELS,
  localDateInputValue,
  todayIsoDate,
} from "../lib/format";
import type {
  BookingEntry,
  ClassPlanSummary,
  Instructor,
  Membership,
  PaymentSchedule,
  ScheduleDetail,
  SchedulePage as SchedulePageData,
  Student,
} from "../types";
import { PaymentScheduleModal, PaymentStatusButton } from "../components/PaymentStatus";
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

type AttendanceColumnKey =
  | "confirmation"
  | "attendance"
  | "status"
  | "subscription"
  | "debt"
  | "requested_at"
  | "notes";

const ATTENDANCE_COLUMNS_META: Array<{ key: AttendanceColumnKey; label: string; defaultOn: boolean }> = [
  { key: "confirmation", label: "Запись", defaultOn: true },
  { key: "attendance", label: "Посещение", defaultOn: true },
  { key: "status", label: "Статус", defaultOn: true },
  { key: "subscription", label: "Абонемент", defaultOn: false },
  { key: "debt", label: "Долг", defaultOn: false },
  { key: "requested_at", label: "Дата записи", defaultOn: false },
  { key: "notes", label: "Примечания", defaultOn: false },
];

const ATTENDANCE_COLS_STORAGE_KEY = "yogaos.schedule.attendance_cols";

function loadInitialCols(): Record<AttendanceColumnKey, boolean> {
  const defaults = Object.fromEntries(
    ATTENDANCE_COLUMNS_META.map((c) => [c.key, c.defaultOn]),
  ) as Record<AttendanceColumnKey, boolean>;
  try {
    const raw = localStorage.getItem(ATTENDANCE_COLS_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<Record<AttendanceColumnKey, boolean>>;
    return { ...defaults, ...parsed };
  } catch {
    return defaults;
  }
}

export function SchedulePage({
  studio,
  initialScheduleId,
  onClearInitialSchedule,
  onOpenGroupWork,
}: {
  studio: Membership;
  initialScheduleId?: string | null;
  onClearInitialSchedule?: () => void;
  onOpenGroupWork: (scheduleId: string) => void;
}) {
  const isAdmin = isAdminRole(studio.role);
  const isStaff = isStaffRole(studio.role);
  const [startDate, setStartDate] = useState(todayIsoDate());
  const [days, setDays] = useState<"1" | "7" | "14">("7");
  const [page, setPage] = useState<SchedulePageData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [selectedId, setSelectedId] = useState<string | null>(initialScheduleId || null);
  const [detailsOpen, setDetailsOpen] = useState(Boolean(initialScheduleId));
  const [detail, setDetail] = useState<ScheduleDetail | null>(null);
  const [bookings, setBookings] = useState<BookingEntry[]>([]);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState("");
  const detailsSectionRef = React.useRef<HTMLElement | null>(null);

  const [students, setStudents] = useState<Student[]>([]);
  const [bookStudentId, setBookStudentId] = useState("");
  const [bookingBusy, setBookingBusy] = useState(false);

  const [paymentModal, setPaymentModal] = useState<BookingEntry | null>(null);
  const [paymentRubles, setPaymentRubles] = useState("1400");
  const [scheduleModal, setScheduleModal] = useState<PaymentSchedule | null>(null);
  const [colsMenuOpen, setColsMenuOpen] = useState(false);
  const [visibleCols, setVisibleCols] = useState<Record<AttendanceColumnKey, boolean>>(loadInitialCols);
  const [hoveredBlockId, setHoveredBlockId] = useState<string | null>(null);
  const [pinnedBlockId, setPinnedBlockId] = useState<string | null>(null);

  function toggleColumn(key: AttendanceColumnKey) {
    setVisibleCols((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      try {
        localStorage.setItem(ATTENDANCE_COLS_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }

  const [createOpen, setCreateOpen] = useState(false);
  const [scheduleToEdit, setScheduleToEdit] = useState<ScheduleDetail | null>(null);
  const [plans, setPlans] = useState<ClassPlanSummary[]>([]);
  const [instructors, setInstructors] = useState<Instructor[]>([]);
  const [newClassId, setNewClassId] = useState("");
  const [newInstructorId, setNewInstructorId] = useState("");
  const [newRoom, setNewRoom] = useState("Зал света");
  const [newStart, setNewStart] = useState(localDateInputValue(24));
  const [newDuration, setNewDuration] = useState("60");
  const [newCapacity, setNewCapacity] = useState("12");
  const [newOccurrences, setNewOccurrences] = useState("1");
  const [newWaitlist, setNewWaitlist] = useState(true);
  const [createBusy, setCreateBusy] = useState(false);
  const [createError, setCreateError] = useState("");

  useEffect(() => {
    if (initialScheduleId) {
      setSelectedId(initialScheduleId);
      setDetailsOpen(true);
      onClearInitialSchedule?.();
    }
  }, [initialScheduleId]);

  function handleSelectSchedule(id: string) {
    if (selectedId === id) {
      setDetailsOpen((open) => !open);
      return;
    }
    setSelectedId(id);
    setDetailsOpen(true);
    setPinnedBlockId(null);
    setHoveredBlockId(null);
    requestAnimationFrame(() => {
      detailsSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    });
  }

  async function loadList() {
    setLoading(true);
    setError("");
    try {
      const data = await apiRequest<SchedulePageData>("/schedules", {
        orgId: studio.organization_id,
        query: { start: startDate, days: Number(days), limit: 50 },
      });
      setPage(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось загрузить расписание.");
    } finally {
      setLoading(false);
    }
  }

  async function loadDetail(id: string) {
    setDetailLoading(true);
    setDetailError("");
    try {
      const [sch, bk] = await Promise.all([
        apiRequest<ScheduleDetail>(`/schedules/${id}`, { orgId: studio.organization_id }),
        apiRequest<{ items: BookingEntry[] }>(`/schedules/${id}/bookings`, {
          orgId: studio.organization_id,
          query: { limit: 50 },
        }).catch(() => ({ items: [] })),
      ]);
      setDetail(sch);
      setBookings(bk.items);
    } catch (err) {
      setDetailError(err instanceof Error ? err.message : "Не удалось открыть занятие.");
    } finally {
      setDetailLoading(false);
    }
  }

  useEffect(() => {
    void loadList();
  }, [studio.organization_id, startDate, days]);

  useEffect(() => {
    if (selectedId) void loadDetail(selectedId);
    else {
      setDetail(null);
      setBookings([]);
    }
  }, [selectedId, studio.organization_id]);

  useEffect(() => {
    if (!isAdmin) return;
    apiRequest<Student[]>("/students", {
      orgId: studio.organization_id,
      query: { is_active: true, limit: 100 },
    })
      .then((list) => {
        setStudents(list);
        if (list[0]) setBookStudentId((prev) => prev || list[0].id);
      })
      .catch(() => {});
  }, [studio.organization_id, isAdmin]);

  async function openScheduleForm(existing: ScheduleDetail | null = null) {
    setScheduleToEdit(existing);
    setCreateError("");
    setCreateOpen(true);
    setNewClassId("");
    setNewInstructorId(existing?.instructor_id || "");
    setNewRoom(existing?.room || "Зал света");
    setNewStart(existing ? new Intl.DateTimeFormat("sv-SE", {
      timeZone: existing.timezone, year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit",
    }).format(new Date(existing.starts_at)).replace(" ", "T") : localDateInputValue(24));
    setNewDuration(existing ? String(durationMinutes(existing.starts_at, existing.ends_at)) : "60");
    setNewCapacity(String(existing?.capacity ?? 12));
    setNewOccurrences("1");
    setNewWaitlist(existing?.waitlist_enabled ?? true);
    try {
      const [pl, ins] = await Promise.all([
        existing ? Promise.resolve({ items: [] }) : apiRequest<{ items: ClassPlanSummary[] }>("/classes", {
          orgId: studio.organization_id,
          query: { is_template: false, limit: 50 },
        }),
        apiRequest<Instructor[]>("/schedules/instructors", { orgId: studio.organization_id }),
      ]);
      setPlans(pl.items);
      setInstructors(ins);
      if (pl.items[0]) setNewClassId(pl.items[0].id);
      if (!existing?.instructor_id && ins[0]) setNewInstructorId(ins[0].id);
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : "Не удалось загрузить справочники.");
    }
  }

  async function handleScheduleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const chosenPlan = plans.find((p) => p.id === newClassId);
    const timezone = scheduleToEdit?.timezone ?? page?.timezone;
    if (!timezone || (!chosenPlan && !scheduleToEdit)) return;
    setCreateBusy(true);
    setCreateError("");
    try {
      const startDt = new Date(`${newStart}:00Z`);
      const endDt = new Date(startDt.getTime() + Number(newDuration) * 60_000);
      const saved = await apiRequest<{ id: string }>(scheduleToEdit ? `/schedules/${scheduleToEdit.id}` : "/schedules", {
        method: scheduleToEdit ? "PUT" : "POST",
        orgId: studio.organization_id,
        body: {
          ...(chosenPlan && !scheduleToEdit ? {
            class_id: chosenPlan.id, class_version: chosenPlan.version, occurrences: Number(newOccurrences),
          } : {}),
          instructor_id: newInstructorId,
          room: newRoom.trim(),
          timezone,
          starts_at: startDt.toISOString().slice(0, 19),
          ends_at: endDt.toISOString().slice(0, 19),
          capacity: Number(newCapacity),
          waitlist_enabled: newWaitlist,
        },
      });
      setCreateOpen(false);
      await Promise.all([loadList(), scheduleToEdit ? loadDetail(saved.id) : undefined]);
      setSelectedId(saved.id);
      setDetailsOpen(true);
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : "Не удалось сохранить занятие.");
    } finally {
      setCreateBusy(false);
    }
  }

  async function handleBook() {
    if (!detail || !bookStudentId) return;
    setBookingBusy(true);
    setDetailError("");
    try {
      await apiRequest(`/schedules/${detail.id}/book`, {
        method: "POST",
        orgId: studio.organization_id,
        body: { student_id: bookStudentId },
      });
      await Promise.all([loadDetail(detail.id), loadList()]);
    } catch (err) {
      setDetailError(err instanceof Error ? err.message : "Не удалось записать ученика.");
    } finally {
      setBookingBusy(false);
    }
  }

  async function handleCancelBooking(bookingId: string) {
    if (!detail) return;
    setDetailError("");
    try {
      await apiRequest(`/bookings/${bookingId}/cancel`, {
        method: "POST",
        orgId: studio.organization_id,
      });
      await Promise.all([loadDetail(detail.id), loadList()]);
    } catch (err) {
      setDetailError(err instanceof Error ? err.message : "Не удалось отменить запись.");
    }
  }

  async function handleAttendance(bookingId: string, attendance: "present" | "absent" | null) {
    if (!detail) return;
    setDetailError("");
    try {
      await apiRequest(`/attendance/${bookingId}`, {
        method: "POST",
        orgId: studio.organization_id,
        body: { attendance },
      });
      await loadDetail(detail.id);
    } catch (err) {
      setDetailError(err instanceof Error ? err.message : "Не удалось отметить посещение.");
    }
  }

  async function handleSavePayment(e: React.FormEvent) {
    e.preventDefault();
    if (!paymentModal || !detail) return;
    const minor = Math.round(Number(paymentRubles.replace(",", ".")) * 100);
    if (!Number.isFinite(minor) || minor <= 0) return;
    try {
      await apiRequest(`/bookings/${paymentModal.id}/payment`, {
        method: "PUT",
        orgId: studio.organization_id,
        body: { amount_minor: minor },
      });
      setPaymentModal(null);
      await loadDetail(detail.id);
    } catch (err) {
      setDetailError(err instanceof Error ? err.message : "Не удалось подтвердить оплату.");
    }
  }

  async function handleCancelSchedule(futureSeries: boolean) {
    if (!detail) return;
    setDetailError("");
    try {
      await apiRequest(`/schedules/${detail.id}/cancel`, {
        method: "POST",
        orgId: studio.organization_id,
        query: { future_series: futureSeries },
      });
      await Promise.all([loadDetail(detail.id), loadList()]);
    } catch (err) {
      setDetailError(err instanceof Error ? err.message : "Не удалось отменить занятие.");
    }
  }

  const groupedByDay = new Map<string, SchedulePageData["items"]>();
  if (page) {
    for (const item of page.items) {
      const key = formatDate(item.starts_at, { weekday: "long", day: "numeric", month: "long" }, item.timezone);
      const list = groupedByDay.get(key) || [];
      list.push(item);
      groupedByDay.set(key, list);
    }
  }

  const canMarkAttendance = detail ? !detail.cancelled_at && Date.parse(detail.starts_at) <= Date.now() : false;
  const canChangeBookings = detail ? !detail.cancelled_at && Date.parse(detail.starts_at) > Date.now() : false;

  return (
    <div className="space-y-6">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-serif text-3xl font-medium tracking-tight text-ink">Расписание</h1>
          <p className="text-sm text-ink-muted">
            Занятия, лист ожидания, посещаемость и оплаты · {page?.timezone || "Europe/Moscow"}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <SegmentedTabs
            value={days}
            onChange={setDays}
            ariaLabel="Период расписания"
            options={[
              { value: "1", label: "День" },
              { value: "7", label: "Неделя" },
              { value: "14", label: "14 дней" },
            ]}
          />
          <div className="inline-flex items-center rounded-lg border border-line bg-surface">
            <button
              type="button"
              onClick={() => setStartDate((d) => addDaysIso(d, -Number(days)))}
              aria-label="Предыдущий период"
              className="grid h-9 w-9 place-items-center text-ink-muted hover:text-ink cursor-pointer"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => setStartDate(todayIsoDate())}
              className="h-9 px-2.5 text-xs font-medium text-ink hover:bg-surface-subtle cursor-pointer border-x border-line"
            >
              Сегодня
            </button>
            <button
              type="button"
              onClick={() => setStartDate((d) => addDaysIso(d, Number(days)))}
              aria-label="Следующий период"
              className="grid h-9 w-9 place-items-center text-ink-muted hover:text-ink cursor-pointer"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
          {isAdmin ? (
            <Button variant="primary" size="sm" onClick={() => void openScheduleForm()}>
              <Plus className="h-4 w-4" />
              Занятие
            </Button>
          ) : null}
        </div>
      </div>

      {error ? <ErrorBanner message={error} onRetry={loadList} /> : null}

      <div className="space-y-4">
        {/* Schedule list */}
        <section className="rounded-xl border border-line bg-surface overflow-hidden">
          {loading ? (
            <SkeletonRows count={5} />
          ) : groupedByDay.size === 0 ? (
            <EmptyState
              title="В этом периоде занятий нет"
              description="Переключите дату или поставьте новое занятие из сохранённого плана."
              action={
                isAdmin ? (
                  <Button variant="primary" size="sm" onClick={() => void openScheduleForm()}>
                    <Plus className="h-4 w-4" />
                    Добавить занятие
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <div className="divide-y divide-line">
              <div className="flex items-center gap-4 px-5 py-2 text-xs font-medium text-ink-muted">
                <span className="w-[92px] shrink-0">Время</span>
                <span className="flex-1">Занятие</span>
                <span className="w-[96px] shrink-0 text-right">Места</span>
                <span aria-hidden="true" className="w-4 shrink-0" />
              </div>
              {[...groupedByDay.entries()].map(([dayLabel, items]) => (
                <div key={dayLabel}>
                  <div className="border-b border-line bg-surface-subtle/60 px-5 py-2 text-xs font-semibold text-ink-muted capitalize">
                    {dayLabel}
                  </div>
                  <div className="divide-y divide-line">
                    {items.map((item) => {
                      const active = selectedId === item.id;
                      const cancelled = Boolean(item.cancelled_at);
                      const started = Date.parse(item.starts_at) <= Date.now();
                      const fillPct = item.capacity > 0 ? Math.min(100, Math.round((item.confirmed / item.capacity) * 100)) : 0;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => handleSelectSchedule(item.id)}
                          aria-expanded={active && detailsOpen}
                          className={`flex w-full items-center gap-4 px-5 py-4 text-left cursor-pointer ${
                            active ? "bg-accent-soft/70" : "hover:bg-surface-subtle"
                          }`}
                        >
                          <div className="w-[92px] shrink-0">
                            <p className="font-mono text-sm font-medium tabular-nums text-ink">
                              {formatTime(item.starts_at, item.timezone)}–{formatTime(item.ends_at, item.timezone)}
                            </p>
                            <p className="font-mono text-[11px] tabular-nums text-ink-subtle">
                              {durationMinutes(item.starts_at, item.ends_at)} мин
                            </p>
                          </div>
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <p className={`truncate text-sm font-semibold ${cancelled ? "line-through text-ink-subtle" : "text-ink"}`}>
                              {item.title}
                            </p>
                            <p className="truncate text-xs text-ink-muted">
                              {item.room} · {item.instructor_name}
                              {item.series_id ? " · Серия" : ""}
                              {cancelled ? " · Отменено" : started ? " · Идёт / прошло" : ""}
                            </p>
                          </div>
                          <div className="w-[96px] shrink-0 text-right space-y-1.5">
                            <p className="font-mono text-xs tabular-nums text-ink">
                              {item.confirmed} / {item.capacity}
                              {item.waitlisted > 0 ? (
                                <span className="text-amber-700 dark:text-amber-400"> +{item.waitlisted}</span>
                              ) : null}
                            </p>
                            <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-subtle">
                              <div
                                className={`h-full rounded-full ${cancelled ? "bg-ink-subtle/40" : "bg-accent"}`}
                                style={{ width: `${fillPct}%` }}
                              />
                            </div>
                          </div>
                          <ChevronDown
                            className={`h-4 w-4 shrink-0 text-ink-subtle transition-transform ${
                              active && detailsOpen ? "rotate-180 text-ink" : ""
                            }`}
                          />
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Collapsible lesson details panel under the schedule */}
        {selectedId ? (
          <section ref={detailsSectionRef} className="rounded-xl border border-line bg-surface">
            <div className={`flex items-center justify-between gap-3 px-5 py-4 ${detailsOpen ? "border-b border-line" : ""}`}>
              <button
                type="button"
                onClick={() => setDetailsOpen((open) => !open)}
                aria-expanded={detailsOpen}
                className="flex min-w-0 flex-1 items-center gap-2.5 text-left cursor-pointer"
              >
                <ChevronDown
                  className={`h-4 w-4 shrink-0 text-ink-muted transition-transform ${detailsOpen ? "rotate-180" : ""}`}
                />
                <div className="min-w-0">
                  <h2 className="truncate text-base font-semibold text-ink">
                    Подробности урока: {detail?.title || "Занятие"}
                  </h2>
                  {detail ? (
                    <p className="mt-0.5 text-xs text-ink-muted">
                      {formatDateTime(detail.starts_at, detail.timezone)} · {detail.room} · {detail.instructor_name} ·{" "}
                      <span className="font-mono tabular-nums">{detail.confirmed}/{detail.capacity}</span> мест
                      {detail.waitlisted > 0 ? ` · очередь ${detail.waitlisted}` : ""}
                    </p>
                  ) : null}
                </div>
              </button>
              <div className="flex shrink-0 items-center gap-2">
                {detail ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => onOpenGroupWork(detail.id)}
                  >
                    <ShieldAlert className="h-3.5 w-3.5" />
                    Адаптация
                  </Button>
                ) : null}
                <button
                  type="button"
                  onClick={() => {
                    setSelectedId(null);
                    setDetailsOpen(false);
                  }}
                  aria-label="Закрыть панель"
                  className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-ink-muted hover:bg-surface-subtle cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {detailsOpen ? (
            <div className="p-5 space-y-5">
              {detailError ? <ErrorBanner message={detailError} /> : null}
              {detailLoading && !detail ? (
                <SkeletonRows count={3} />
              ) : detail ? (
                <>

                  {/* Add student to booking */}
                  {isAdmin && canChangeBookings ? (
                    <div className="flex items-center gap-2">
                      <Select value={bookStudentId} onChange={(e) => setBookStudentId(e.target.value)}>
                        {students.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.full_name}
                          </option>
                        ))}
                      </Select>
                      <Button size="md" variant="primary" loading={bookingBusy} onClick={handleBook}>
                        <UserPlus className="h-4 w-4" />
                        Записать
                      </Button>
                    </div>
                  ) : null}

                  {/* Attendance table with customizable columns (trainer & admin only) */}
                  {isStaff ? (
                    <div className={`${isAdmin && canChangeBookings ? "border-t border-line pt-4" : ""} space-y-2.5`}>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="text-xs font-semibold text-ink-muted">
                          Таблица посещений ({bookings.filter((b) => b.status !== "cancelled").length})
                        </h3>
                        <div className="relative">
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => setColsMenuOpen((o) => !o)}
                          >
                            <Columns3 className="h-3.5 w-3.5" />
                            Столбцы
                          </Button>
                          {colsMenuOpen ? (
                            <div className="absolute right-0 top-[calc(100%+6px)] z-30 w-48 rounded-lg border border-line bg-surface p-2 shadow-sm space-y-1">
                              {ATTENDANCE_COLUMNS_META.map((col) => (
                                <label
                                  key={col.key}
                                  className="flex items-center gap-2 rounded-md px-2 py-1.5 text-xs text-ink hover:bg-surface-subtle cursor-pointer"
                                >
                                  <input
                                    type="checkbox"
                                    checked={visibleCols[col.key]}
                                    onChange={() => toggleColumn(col.key)}
                                    className="h-3.5 w-3.5 accent-[#1f4a3a]"
                                  />
                                  <span>{col.label}</span>
                                </label>
                              ))}
                            </div>
                          ) : null}
                        </div>
                      </div>

                      {bookings.length === 0 ? (
                        <p className="text-xs text-ink-subtle py-2">На это занятие пока никто не записан.</p>
                      ) : (
                        <div className="overflow-x-auto rounded-lg border border-line">
                          <table className="w-full text-xs">
                            <thead className="border-b border-line bg-surface-subtle/60 text-ink-muted">
                              <tr>
                                <th className="px-3 py-2 text-left font-medium">Ученик</th>
                                {visibleCols.confirmation ? (
                                  <th className="px-2.5 py-2 text-left font-medium whitespace-nowrap">Запись</th>
                                ) : null}
                                {visibleCols.attendance ? (
                                  <th className="px-2.5 py-2 text-left font-medium whitespace-nowrap">Посещение</th>
                                ) : null}
                                {visibleCols.subscription ? (
                                  <th className="px-2.5 py-2 text-left font-medium whitespace-nowrap">Абонемент</th>
                                ) : null}
                                {visibleCols.debt ? (
                                  <th className="px-2.5 py-2 text-right font-medium whitespace-nowrap">Долг</th>
                                ) : null}
                                {visibleCols.requested_at ? (
                                  <th className="px-2.5 py-2 text-left font-medium whitespace-nowrap">Дата записи</th>
                                ) : null}
                                {visibleCols.notes ? (
                                  <th className="px-2.5 py-2 text-left font-medium whitespace-nowrap">Примечания</th>
                                ) : null}
                                {visibleCols.status ? (
                                  <th className="px-3 py-2 text-right font-medium whitespace-nowrap">Статус</th>
                                ) : null}
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-line">
                              {bookings.map((b) => (
                                <tr key={b.id} className="hover:bg-surface-subtle/40">
                                  <td className="px-3 py-2.5 font-medium text-ink whitespace-nowrap">
                                    <span className={b.status === "cancelled" ? "line-through text-ink-subtle" : ""}>
                                      {b.student_name}
                                    </span>
                                  </td>
                                  {visibleCols.confirmation ? (
                                    <td className="px-2.5 py-2.5 text-ink-subtle whitespace-nowrap">
                                      {b.status === "confirmed"
                                        ? b.confirmed_at
                                          ? "Подтвердил"
                                          : "Записан"
                                        : b.status === "waitlisted"
                                          ? `Очередь #${b.position || 1}`
                                          : "Отменено"}
                                    </td>
                                  ) : null}
                                  {visibleCols.attendance ? (
                                    <td className="px-2.5 py-2.5 whitespace-nowrap">
                                      {b.status === "confirmed" && !detail.cancelled_at ? (
                                        <div className="inline-flex items-center gap-1">
                                          <button
                                            type="button"
                                            onClick={() =>
                                              handleAttendance(b.id, b.attendance === "present" ? null : "present")
                                            }
                                            className={`inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium border cursor-pointer transition-colors ${
                                              b.attendance === "present"
                                                ? "bg-emerald-600 border-emerald-600 text-white"
                                                : "border-line bg-surface text-ink-muted hover:text-ink"
                                            }`}
                                          >
                                            <Check className="h-3 w-3" />
                                            Был
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() =>
                                              handleAttendance(b.id, b.attendance === "absent" ? null : "absent")
                                            }
                                            className={`rounded px-2 py-1 text-[11px] font-medium border cursor-pointer transition-colors ${
                                              b.attendance === "absent"
                                                ? "bg-red-600 border-red-600 text-white"
                                                : "border-line bg-surface text-ink-muted hover:text-ink"
                                            }`}
                                          >
                                            Нет
                                          </button>
                                        </div>
                                      ) : (
                                        <span className="text-ink-subtle">—</span>
                                      )}
                                    </td>
                                  ) : null}
                                  {visibleCols.subscription ? (
                                    <td className="px-2.5 py-2.5 text-ink-muted max-w-[140px] truncate">
                                      {b.payment_schedule?.title || "—"}
                                    </td>
                                  ) : null}
                                  {visibleCols.debt ? (
                                    <td className="px-2.5 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                                      {b.payment_schedule ? (
                                        <span
                                          className={
                                            b.payment_schedule.debt_minor > 0
                                              ? "text-red-600 dark:text-red-400"
                                              : "text-emerald-600 dark:text-emerald-400"
                                          }
                                        >
                                          {formatRubles(b.payment_schedule.debt_minor)}
                                        </span>
                                      ) : (
                                        "—"
                                      )}
                                    </td>
                                  ) : null}
                                  {visibleCols.requested_at ? (
                                    <td className="px-2.5 py-2.5 font-mono tabular-nums text-ink-subtle whitespace-nowrap">
                                      {formatDate(b.requested_at)}
                                    </td>
                                  ) : null}
                                  {visibleCols.notes ? (
                                    <td className="px-2.5 py-2.5 text-ink-subtle max-w-[150px] truncate">
                                      {b.payment_schedule?.notes || "—"}
                                    </td>
                                  ) : null}
                                  {visibleCols.status ? (
                                    <td className="px-3 py-2.5 text-right whitespace-nowrap">
                                      {b.status !== "cancelled" ? (
                                        <PaymentStatusButton
                                          schedule={b.payment_schedule}
                                          onClick={() => {
                                            if (b.payment_schedule) {
                                              setScheduleModal(b.payment_schedule);
                                            }
                                          }}
                                        />
                                      ) : null}
                                    </td>
                                  ) : null}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                      {isAdmin && canChangeBookings && bookings.some((b) => b.status !== "cancelled") ? (
                        <div className="flex flex-wrap items-center gap-1.5 pt-1 text-[11px] text-ink-subtle">
                          <span>Управление записями:</span>
                          {bookings
                            .filter((b) => b.status === "confirmed")
                            .slice(0, 4)
                            .map((b) => (
                              <button
                                key={b.id}
                                type="button"
                                onClick={() => handleCancelBooking(b.id)}
                                className="hover:text-red-600 hover:underline cursor-pointer"
                              >
                                Снять {b.student_name.split(" ")[0]}
                              </button>
                            ))}
                        </div>
                      ) : null}
                    </div>
                  ) : null}

                  {/* Frozen class plan preview with hover/click detailed description (trainer & admin only) */}
                  {isStaff ? (
                    <div className="border-t border-line pt-4 space-y-2">
                      <div className="flex items-center justify-between">
                        <h3 className="text-xs font-semibold text-ink-muted">
                          План занятия (версия {detail.class_version})
                        </h3>
                        <span className="text-[11px] text-ink-subtle">Наведите или нажмите для описания</span>
                      </div>
                      {detail.plan.objective ? (
                        <p className="text-sm leading-relaxed text-ink-muted">{detail.plan.objective}</p>
                      ) : null}
                      <div className="divide-y divide-line border border-line rounded-lg overflow-hidden">
                        {detail.plan.blocks.map((bl, idx) => {
                          const ex = detail.exercises.find((e) => e.id === bl.exercise_id);
                          const isOpen = hoveredBlockId === bl.id || pinnedBlockId === bl.id;
                          return (
                            <div
                              key={bl.id}
                              onMouseEnter={() => setHoveredBlockId(bl.id)}
                              onMouseLeave={() => setHoveredBlockId((prev) => (prev === bl.id ? null : prev))}
                              className="transition-colors"
                            >
                              <button
                                type="button"
                                onClick={() => setPinnedBlockId((prev) => (prev === bl.id ? null : bl.id))}
                                className={`flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left text-xs cursor-pointer ${
                                  isOpen ? "bg-accent-soft/60" : "hover:bg-surface-subtle/60"
                                }`}
                              >
                                <span className="truncate font-medium text-ink">
                                  <span className="text-ink-subtle font-mono mr-1.5">{idx + 1}.</span>
                                  {ex?.title || "Упражнение"}
                                </span>
                                <span className="font-mono tabular-nums text-ink-subtle shrink-0">{bl.minutes} мин</span>
                              </button>

                              {isOpen ? (
                                <div className="border-t border-line/70 bg-canvas/60 px-3.5 py-3 text-xs space-y-1.5">
                                  {ex?.sanskrit_name || ex?.english_name ? (
                                    <p className="text-ink-subtle">
                                      {[ex.sanskrit_name, ex.english_name].filter(Boolean).join(" · ")}
                                    </p>
                                  ) : null}
                                  {ex ? (
                                    <p className="font-medium text-ink-muted">
                                      {KIND_LABELS[ex.kind]} · {LEVEL_LABELS[ex.level]} · {INTENSITY_LABELS[ex.intensity]} интенсивность
                                      {ex.group ? ` · группа «${ex.group}»` : ""}
                                    </p>
                                  ) : null}
                                  {ex?.technique ? (
                                    <p className="leading-relaxed text-ink">{ex.technique}</p>
                                  ) : (
                                    <p className="text-ink-subtle">Подробная техника для этого упражнения пока не заполнена.</p>
                                  )}
                                  {ex?.props && ex.props.length > 0 ? (
                                    <p className="text-ink-muted">
                                      <span className="font-medium text-ink">Реквизит:</span> {ex.props.join(", ")}
                                    </p>
                                  ) : null}
                                  {bl.note ? (
                                    <p className="text-accent-ink">
                                      <span className="font-medium">Подсказка преподавателя:</span> {bl.note}
                                    </p>
                                  ) : null}
                                </div>
                              ) : null}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ) : null}

                  {isAdmin && canChangeBookings ? (
                    <div className="border-t border-line pt-4 flex flex-wrap gap-2">
                      <Button size="sm" onClick={() => void openScheduleForm(detail)}>
                        Редактировать занятие
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => handleCancelSchedule(false)}>
                        Отменить занятие
                      </Button>
                      {detail.series_id ? (
                        <Button size="sm" variant="ghost" onClick={() => handleCancelSchedule(true)}>
                          Отменить всю серию
                        </Button>
                      ) : null}
                    </div>
                  ) : null}
                </>
              ) : null}
            </div>
            ) : null}
          </section>
        ) : null}
      </div>

      {/* Schedule form */}
      <Modal
        open={createOpen}
        title={scheduleToEdit ? "Редактирование занятия" : "Новое занятие в расписании"}
        description={scheduleToEdit ? `${scheduleToEdit.title} · ${scheduleToEdit.timezone}` : "Выберите сохранённый план, преподавателя, зал и количество повторов."}
        onClose={() => setCreateOpen(false)}
      >
        <form onSubmit={handleScheduleSubmit} className="space-y-4">
          {!scheduleToEdit ? <Field label="План занятия">
            <Select value={newClassId} onChange={(e) => setNewClassId(e.target.value)} required>
              {plans.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title} ({p.target_minutes} мин)
                </option>
              ))}
            </Select>
          </Field> : null}
          <div className="grid sm:grid-cols-2 gap-4">
            <Field label="Преподаватель">
              <Select value={newInstructorId} onChange={(e) => setNewInstructorId(e.target.value)} required>
                {instructors.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.full_name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Зал">
              <Input value={newRoom} onChange={(e) => setNewRoom(e.target.value)} required />
            </Field>
          </div>
          <div className="grid sm:grid-cols-2 gap-4">
            <Field label="Дата и время начала">
              <Input type="datetime-local" value={newStart} onChange={(e) => setNewStart(e.target.value)} required />
            </Field>
            <Field label="Длительность (мин)">
              <Input type="number" min={1} max={720} value={newDuration} onChange={(e) => setNewDuration(e.target.value)} required />
            </Field>
          </div>
          <div className="grid sm:grid-cols-2 gap-4">
            <Field label="Вместимость">
              <Input type="number" min={1} max={100} value={newCapacity} onChange={(e) => setNewCapacity(e.target.value)} required />
            </Field>
            {!scheduleToEdit ? <Field label="Еженедельных повторов (1–12)">
              <Input type="number" min={1} max={12} value={newOccurrences} onChange={(e) => setNewOccurrences(e.target.value)} required />
            </Field> : null}
          </div>
          <label className="flex items-center gap-2 text-sm text-ink cursor-pointer">
            <input type="checkbox" checked={newWaitlist} onChange={(e) => setNewWaitlist(e.target.checked)} className="h-4 w-4 accent-[#1f4a3a]" />
            Включить лист ожидания при заполнении зала
          </label>
          {createError ? <ErrorBanner message={createError} /> : null}
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setCreateOpen(false)}>
              Отмена
            </Button>
            <Button type="submit" variant="primary" loading={createBusy}>
              {scheduleToEdit ? "Сохранить" : "Создать"}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Verify Payment Modal */}
      <Modal
        open={Boolean(paymentModal)}
        title="Подтверждение оплаты"
        description={paymentModal ? `${paymentModal.student_name}` : ""}
        onClose={() => setPaymentModal(null)}
      >
        <form onSubmit={handleSavePayment} className="space-y-4">
          <Field label="Сумма, ₽">
            <Input
              type="number"
              min={1}
              step="1"
              value={paymentRubles}
              onChange={(e) => setPaymentRubles(e.target.value)}
              required
            />
          </Field>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setPaymentModal(null)}>
              Отмена
            </Button>
            <Button type="submit" variant="primary">
              Подтвердить оплату
            </Button>
          </div>
        </form>
      </Modal>
      {/* Payment Schedule Modal (linked from Status icon) */}
      <PaymentScheduleModal
        open={Boolean(scheduleModal)}
        schedule={scheduleModal}
        orgId={studio.organization_id}
        canEdit={isAdmin}
        onClose={() => setScheduleModal(null)}
        onSaved={() => {
          if (detail) void loadDetail(detail.id);
        }}
      />
    </div>
  );
}
