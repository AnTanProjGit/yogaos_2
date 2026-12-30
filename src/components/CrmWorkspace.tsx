import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Check, Pencil, Plus, Trash2 } from "lucide-react";
import { ApiError, apiRequest } from "../lib/api";
import {
  formatDate,
  formatDateTime,
  formatRubles,
  formatTime,
} from "../lib/format";
import type {
  AttendanceRow,
  CrmLead,
  PaymentSchedule,
  Student,
  StudioMember,
  SubscriptionPlan,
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
} from "./ui";
import { PaymentScheduleModal, PaymentStatusButton } from "./PaymentStatus";
import { PaymentTimeline } from "./PaymentTimeline";
import { AttendanceMatrix } from "./AttendanceMatrix";

type CrmSubTab = "payments" | "subscriptions" | "students" | "attendance" | "leads";

const LEAD_STAGE_LABELS: Record<CrmLead["stage"], string> = {
  new: "Новая заявка",
  trial: "Пробное занятие",
  active: "Активный клиент",
  paused: "Пауза",
};

const LEAD_STAGE_CLASSES: Record<CrmLead["stage"], string> = {
  new: "text-sky-600 dark:text-sky-400",
  trial: "text-amber-600 dark:text-amber-400",
  active: "text-emerald-600 dark:text-emerald-400",
  paused: "text-ink-subtle",
};

export function CrmWorkspace({
  orgId,
  members,
  schedules,
  students,
  loading,
  error,
  onReload,
  onOpenNewPayment,
}: {
  orgId: string;
  members: StudioMember[];
  schedules: PaymentSchedule[];
  students: Student[];
  loading: boolean;
  error: string;
  onReload: () => Promise<void>;
  onOpenNewPayment: (defaults?: { instructorId?: string; subPlanId?: string; title?: string; priceRub?: string }) => void;
}) {
  const [subTab, setSubTab] = useState<CrmSubTab>("payments");
  const [trainerFilter, setTrainerFilter] = useState<string>("all");

  // Extra CRM PostgreSQL tables
  const [subscriptions, setSubscriptions] = useState<SubscriptionPlan[]>([]);
  const [attendanceRows, setAttendanceRows] = useState<AttendanceRow[]>([]);
  const [leads, setLeads] = useState<CrmLead[]>([]);
  const [crmLoading, setCrmLoading] = useState(true);
  const [crmError, setCrmError] = useState("");
  const [editingPs, setEditingPs] = useState<PaymentSchedule | null>(null);

  // Subscription modal
  const [subModalOpen, setSubModalOpen] = useState(false);
  const [editingSub, setEditingSub] = useState<SubscriptionPlan | null>(null);
  const [subTitle, setSubTitle] = useState("");
  const [subDesc, setSubDesc] = useState("");
  const [subInstructor, setSubInstructor] = useState("");
  const [subRoom, setSubRoom] = useState("Зал света");
  const [subSessions, setSubSessions] = useState("8");
  const [subDays, setSubDays] = useState("30");
  const [subPrice, setSubPrice] = useState("8000");
  const [subActive, setSubActive] = useState(true);
  const [subBusy, setSubBusy] = useState(false);

  // Student modal
  const [stModalOpen, setStModalOpen] = useState(false);
  const [editingStudent, setEditingStudent] = useState<Student | null>(null);
  const [stName, setStName] = useState("");
  const [stPhone, setStPhone] = useState("");
  const [stEmail, setStEmail] = useState("");
  const [stNotes, setStNotes] = useState("");
  const [stActive, setStActive] = useState(true);
  const [stBusy, setStBusy] = useState(false);

  // Lead modal
  const [leadModalOpen, setLeadModalOpen] = useState(false);
  const [editingLead, setEditingLead] = useState<CrmLead | null>(null);
  const [ldName, setLdName] = useState("");
  const [ldContact, setLdContact] = useState("");
  const [ldInstructor, setLdInstructor] = useState("");
  const [ldSubPlan, setLdSubPlan] = useState("");
  const [ldStage, setLdStage] = useState<CrmLead["stage"]>("new");
  const [ldNextDate, setLdNextDate] = useState("");
  const [ldNotes, setLdNotes] = useState("");
  const [ldBusy, setLdBusy] = useState(false);

  const trainers = useMemo(
    () => members.filter((m) => m.role !== "student"),
    [members],
  );

  const loadCrmTables = useCallback(async () => {
    setCrmLoading(true);
    setCrmError("");
    try {
      const [subs, att, ld] = await Promise.all([
        apiRequest<SubscriptionPlan[]>("/crm/subscriptions", { orgId }),
        apiRequest<AttendanceRow[]>("/crm/attendance", { orgId }),
        apiRequest<CrmLead[]>("/crm/leads", { orgId }),
      ]);
      setSubscriptions(subs);
      setAttendanceRows(att);
      setLeads(ld);
    } catch (err) {
      setCrmError(err instanceof ApiError ? err.message : "Не удалось загрузить таблицы CRM.");
    } finally {
      setCrmLoading(false);
    }
  }, [orgId]);

  useEffect(() => {
    void loadCrmTables();
  }, [loadCrmTables]);

  const reloadAll = async () => {
    await Promise.all([onReload(), loadCrmTables()]);
  };

  // Helper: map student -> instructor IDs from bookings & payments
  const studentTrainerMap = useMemo(() => {
    const map = new Map<string, Set<string>>();
    for (const r of attendanceRows) {
      if (!r.instructor_id) continue;
      const set = map.get(r.student_id) || new Set<string>();
      set.add(r.instructor_id);
      map.set(r.student_id, set);
    }
    for (const ps of schedules) {
      if (!ps.instructor_id) continue;
      const set = map.get(ps.student_id) || new Set<string>();
      set.add(ps.instructor_id);
      map.set(ps.student_id, set);
    }
    return map;
  }, [attendanceRows, schedules]);

  const roomByTrainerId = useMemo(() => {
    const map = new Map<string, string>();
    for (const sp of subscriptions) {
      if (sp.instructor_id && sp.room && !map.has(sp.instructor_id)) {
        map.set(sp.instructor_id, sp.room);
      }
    }
    for (const row of attendanceRows) {
      if (row.instructor_id && row.room && !map.has(row.instructor_id)) {
        map.set(row.instructor_id, row.room);
      }
    }
    return map;
  }, [subscriptions, attendanceRows]);

  const filteredPayments = useMemo(
    () =>
      trainerFilter === "all"
        ? schedules
        : schedules.filter((ps) => ps.instructor_id === trainerFilter),
    [schedules, trainerFilter],
  );

  const filteredSubscriptions = useMemo(
    () =>
      trainerFilter === "all"
        ? subscriptions
        : subscriptions.filter((sp) => sp.instructor_id === trainerFilter),
    [subscriptions, trainerFilter],
  );

  const filteredAttendance = useMemo(
    () =>
      trainerFilter === "all"
        ? attendanceRows
        : attendanceRows.filter((row) => row.instructor_id === trainerFilter),
    [attendanceRows, trainerFilter],
  );

  const filteredLeads = useMemo(
    () =>
      trainerFilter === "all"
        ? leads
        : leads.filter((ld) => ld.instructor_id === trainerFilter),
    [leads, trainerFilter],
  );

  const filteredStudents = useMemo(
    () =>
      trainerFilter === "all"
        ? students
        : students.filter((st) => studentTrainerMap.get(st.id)?.has(trainerFilter)),
    [students, studentTrainerMap, trainerFilter],
  );

  const paymentByStudent = useMemo(() => {
    const map = new Map<string, PaymentSchedule>();
    for (const ps of schedules) {
      if (!map.has(ps.student_id) || (trainerFilter !== "all" && ps.instructor_id === trainerFilter)) {
        map.set(ps.student_id, ps);
      }
    }
    return map;
  }, [schedules, trainerFilter]);

  // --- Handlers: Subscriptions ---
  function openSubModal(sp: SubscriptionPlan | null) {
    setEditingSub(sp);
    setSubTitle(sp?.title || "");
    setSubDesc(sp?.description || "");
    const defaultIns = sp?.instructor_id || (trainerFilter !== "all" ? trainerFilter : trainers[0]?.user.id || "");
    setSubInstructor(defaultIns);
    setSubRoom(sp?.room || roomByTrainerId.get(defaultIns) || "Зал света");
    setSubSessions(String(sp?.sessions_count ?? 8));
    setSubDays(String(sp?.duration_days ?? 30));
    setSubPrice(String((sp?.price_minor ?? 800000) / 100));
    setSubActive(sp ? sp.is_active : true);
    setSubModalOpen(true);
  }

  async function handleSaveSub(e: React.FormEvent) {
    e.preventDefault();
    setSubBusy(true);
    setCrmError("");
    try {
      const body = {
        title: subTitle.trim(),
        description: subDesc.trim(),
        instructor_id: subInstructor || null,
        room: subRoom.trim() || null,
        sessions_count: Math.max(1, Number(subSessions) || 8),
        duration_days: Math.max(1, Number(subDays) || 30),
        price_minor: Math.max(0, Math.round((Number(subPrice) || 0) * 100)),
        is_active: subActive,
      };
      await apiRequest(editingSub ? `/crm/subscriptions/${editingSub.id}` : "/crm/subscriptions", {
        method: editingSub ? "PUT" : "POST",
        orgId,
        body,
      });
      setSubModalOpen(false);
      await loadCrmTables();
    } catch (err) {
      setCrmError(err instanceof ApiError ? err.message : "Не удалось сохранить абонемент.");
    } finally {
      setSubBusy(false);
    }
  }

  async function handleDeleteSub(id: string) {
    try {
      await apiRequest(`/crm/subscriptions/${id}`, { method: "DELETE", orgId });
      await loadCrmTables();
    } catch (err) {
      setCrmError(err instanceof ApiError ? err.message : "Не удалось удалить абонемент.");
    }
  }

  // --- Handlers: Students ---
  function openStudentModal(st: Student | null) {
    setEditingStudent(st);
    setStName(st?.full_name || "");
    setStPhone(st?.phone || "");
    setStEmail(st?.email || "");
    setStNotes(st?.notes || "");
    setStActive(st ? st.is_active : true);
    setStModalOpen(true);
  }

  async function handleSaveStudent(e: React.FormEvent) {
    e.preventDefault();
    setStBusy(true);
    setCrmError("");
    try {
      const body = {
        full_name: stName.trim(),
        phone: stPhone.trim() || null,
        email: stEmail.trim() || null,
        notes: stNotes.trim() || null,
        is_active: stActive,
      };
      await apiRequest(editingStudent ? `/students/${editingStudent.id}` : "/students", {
        method: editingStudent ? "PATCH" : "POST",
        orgId,
        body,
      });
      setStModalOpen(false);
      await onReload();
    } catch (err) {
      setCrmError(err instanceof ApiError ? err.message : "Не удалось сохранить ученика.");
    } finally {
      setStBusy(false);
    }
  }

  // --- Handlers: Attendance inline ---
  async function handleMarkAttendance(row: AttendanceRow, value: "present" | "absent" | null) {
    setCrmError("");
    try {
      await apiRequest(`/attendance/${row.booking_id}`, {
        method: "POST",
        orgId,
        body: { attendance: value },
      });
      await loadCrmTables();
    } catch (err) {
      setCrmError(err instanceof ApiError ? err.message : "Не удалось отметить посещение.");
    }
  }

  // --- Handlers: Leads ---
  function openLeadModal(ld: CrmLead | null) {
    setEditingLead(ld);
    setLdName(ld?.full_name || "");
    setLdContact(ld?.contact || "");
    setLdInstructor(ld?.instructor_id || (trainerFilter !== "all" ? trainerFilter : trainers[0]?.user.id || ""));
    setLdSubPlan(ld?.subscription_plan_id || "");
    setLdStage(ld?.stage || "new");
    setLdNextDate(ld?.next_contact_date ? ld.next_contact_date.slice(0, 10) : "");
    setLdNotes(ld?.notes || "");
    setLeadModalOpen(true);
  }

  async function handleSaveLead(e: React.FormEvent) {
    e.preventDefault();
    setLdBusy(true);
    setCrmError("");
    try {
      const body = {
        full_name: ldName.trim(),
        contact: ldContact.trim(),
        instructor_id: ldInstructor || null,
        subscription_plan_id: ldSubPlan || null,
        stage: ldStage,
        next_contact_date: ldNextDate ? new Date(`${ldNextDate}T12:00:00Z`).toISOString() : null,
        notes: ldNotes.trim() || null,
      };
      await apiRequest(editingLead ? `/crm/leads/${editingLead.id}` : "/crm/leads", {
        method: editingLead ? "PUT" : "POST",
        orgId,
        body,
      });
      setLeadModalOpen(false);
      await loadCrmTables();
    } catch (err) {
      setCrmError(err instanceof ApiError ? err.message : "Не удалось сохранить заявку.");
    } finally {
      setLdBusy(false);
    }
  }

  async function handleDeleteLead(id: string) {
    try {
      await apiRequest(`/crm/leads/${id}`, { method: "DELETE", orgId });
      await loadCrmTables();
    } catch (err) {
      setCrmError(err instanceof ApiError ? err.message : "Не удалось удалить заявку.");
    }
  }

  return (
    <div className="space-y-5">
      {/* Trainer / Group Stream Separation Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-surface px-4 py-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setTrainerFilter("all")}
            className={`h-8 rounded-md px-3 text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
              trainerFilter === "all"
                ? "bg-accent text-white"
                : "text-ink-muted hover:bg-surface-subtle hover:text-ink"
            }`}
          >
            Все потоки
          </button>
          {trainers.map((t) => {
            const room = roomByTrainerId.get(t.user.id);
            const active = trainerFilter === t.user.id;
            return (
              <button
                key={t.user.id}
                type="button"
                onClick={() => setTrainerFilter(t.user.id)}
                className={`h-8 rounded-md px-3 text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
                  active
                    ? "bg-accent text-white"
                    : "text-ink-muted hover:bg-surface-subtle hover:text-ink"
                }`}
              >
                {t.user.full_name}
                {room ? <span className={active ? " opacity-80" : " text-ink-subtle"}> · {room}</span> : null}
              </button>
            );
          })}
        </div>
        <span className="text-[11px] text-ink-subtle whitespace-nowrap">
          Сохранение напрямую в PostgreSQL
        </span>
      </div>

      {/* Classic CRM Sub-Navigation */}
      <div className="overflow-x-auto max-w-full">
        <SegmentedTabs
          value={subTab}
          onChange={setSubTab}
          ariaLabel="Таблицы CRM"
          options={[
            { value: "payments", label: "График платежей", count: filteredPayments.length },
            { value: "subscriptions", label: "Абонементы", count: filteredSubscriptions.length },
            { value: "students", label: "Ученики", count: filteredStudents.length },
            { value: "attendance", label: "График посещений", count: filteredAttendance.length },
            { value: "leads", label: "Заявки и заметки", count: filteredLeads.length },
          ]}
        />
      </div>

      {error ? <ErrorBanner message={error} onRetry={reloadAll} /> : null}
      {crmError ? <ErrorBanner message={crmError} onRetry={loadCrmTables} /> : null}

      {/* 1. PAYMENT SCHEDULE */}
      {subTab === "payments" ? (
        <div className="space-y-6">
          {loading ? (
            <section className="rounded-xl border border-line bg-surface">
              <SkeletonRows count={4} />
            </section>
          ) : (
            <PaymentTimeline
              schedules={filteredPayments}
              onSelectSchedule={setEditingPs}
              headerAction={
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() =>
                    onOpenNewPayment(
                      trainerFilter !== "all" ? { instructorId: trainerFilter } : undefined,
                    )
                  }
                >
                  <Plus className="h-4 w-4" />
                  Новый график
                </Button>
              }
            />
          )}

          <section className="rounded-xl border border-line bg-surface overflow-hidden">
            <div className="border-b border-line px-6 py-4 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-ink">Все графики оплат учеников</h2>
                <p className="text-xs text-ink-subtle">
                  Нажмите на иконку в столбце «Статус», чтобы открыть график платежей, скидки, долги и заметки.
                </p>
              </div>
              <span className="font-mono text-xs tabular-nums text-ink-subtle">{filteredPayments.length}</span>
            </div>
            {loading ? (
              <SkeletonRows count={4} />
            ) : filteredPayments.length === 0 ? (
              <EmptyState title="В этом потоке графиков платежей нет" />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="border-b border-line bg-surface-subtle/50 text-xs text-ink-muted">
                    <tr>
                      <th className="px-6 py-3 text-left font-medium">Дата</th>
                      <th className="px-4 py-3 text-left font-medium">Ученик</th>
                      <th className="px-4 py-3 text-left font-medium">Абонемент и поток</th>
                      <th className="px-4 py-3 text-right font-medium">Скидка</th>
                      <th className="px-4 py-3 text-right font-medium">Оплачено / План</th>
                      <th className="px-6 py-3 text-right font-medium">Статус</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {filteredPayments.map((ps) => (
                      <tr key={ps.id} className="hover:bg-surface-subtle/40">
                        <td className="px-6 py-3.5 font-mono text-xs tabular-nums text-ink-muted whitespace-nowrap">
                          {ps.due_date
                            ? formatDate(ps.due_date, { day: "numeric", month: "short", year: "numeric" })
                            : "—"}
                        </td>
                        <td className="px-4 py-3.5 font-medium text-ink whitespace-nowrap">
                          {ps.student_name || "Ученик"}
                        </td>
                        <td className="px-4 py-3.5 text-ink-muted">
                          <p className="text-ink font-medium">{ps.title}</p>
                          <p className="text-xs text-ink-subtle truncate max-w-[280px]">
                            {ps.instructor_name || "Общий поток"}
                            {ps.notes ? ` · ${ps.notes}` : ""}
                          </p>
                        </td>
                        <td className="px-4 py-3.5 text-right font-mono text-xs tabular-nums text-accent-ink whitespace-nowrap">
                          {ps.discount_minor > 0 ? formatRubles(ps.discount_minor) : "—"}
                        </td>
                        <td className="px-4 py-3.5 text-right font-mono text-xs tabular-nums text-ink whitespace-nowrap">
                          {formatRubles(ps.paid_amount_minor)} / {formatRubles(ps.net_amount_minor)}
                        </td>
                        <td className="px-6 py-3.5 text-right whitespace-nowrap">
                          <PaymentStatusButton schedule={ps} showLabel onClick={() => setEditingPs(ps)} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      ) : null}

      {/* 2. SUBSCRIPTIONS CATALOG WITH DESCRIPTIONS */}
      {subTab === "subscriptions" ? (
        <section className="rounded-xl border border-line bg-surface overflow-hidden">
          <div className="border-b border-line px-6 py-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-ink">Абонементы и группы с описанием</h2>
              <p className="text-xs text-ink-subtle">
                Отдельные направления и абонементы для каждого тренера и зала студии.
              </p>
            </div>
            <Button variant="primary" size="sm" onClick={() => openSubModal(null)}>
              <Plus className="h-4 w-4" />
              Новый абонемент
            </Button>
          </div>
          {crmLoading ? (
            <SkeletonRows count={4} />
          ) : filteredSubscriptions.length === 0 ? (
            <EmptyState title="Абонементов в этом потоке пока нет" description="Добавьте первую группу или абонемент с описанием." />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="border-b border-line bg-surface-subtle/50 text-xs text-ink-muted">
                  <tr>
                    <th className="px-6 py-3 text-left font-medium">Название и описание</th>
                    <th className="px-4 py-3 text-left font-medium">Тренер и зал</th>
                    <th className="px-4 py-3 text-right font-medium">Занятий / срок</th>
                    <th className="px-4 py-3 text-right font-medium">Стоимость</th>
                    <th className="px-6 py-3 text-right font-medium">Действия</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {filteredSubscriptions.map((sp) => (
                    <tr key={sp.id} className="hover:bg-surface-subtle/40 align-top">
                      <td className="px-6 py-4 max-w-[420px]">
                        <p className="font-semibold text-ink">
                          {sp.title}
                          {!sp.is_active ? (
                            <span className="ml-2 text-xs font-normal text-ink-subtle">(архив)</span>
                          ) : null}
                        </p>
                        <p className="mt-1 text-xs leading-relaxed text-ink-muted">
                          {sp.description || "Описание не задано."}
                        </p>
                      </td>
                      <td className="px-4 py-4 whitespace-nowrap text-xs">
                        <p className="font-medium text-ink">{sp.instructor_name}</p>
                        <p className="text-ink-subtle">{sp.room || "Без зала"}</p>
                      </td>
                      <td className="px-4 py-4 text-right font-mono text-xs tabular-nums text-ink-muted whitespace-nowrap">
                        {sp.sessions_count} зан. · {sp.duration_days} дн.
                      </td>
                      <td className="px-4 py-4 text-right font-mono text-sm font-semibold tabular-nums text-ink whitespace-nowrap">
                        {formatRubles(sp.price_minor)}
                      </td>
                      <td className="px-6 py-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() =>
                              onOpenNewPayment({
                                instructorId: sp.instructor_id || undefined,
                                subPlanId: sp.id,
                                title: sp.title,
                                priceRub: String(sp.price_minor / 100),
                              })
                            }
                          >
                            Оформить
                          </Button>
                          <button
                            type="button"
                            onClick={() => openSubModal(sp)}
                            aria-label="Редактировать абонемент"
                            className="grid h-8 w-8 place-items-center rounded-md text-ink-muted hover:bg-surface-subtle hover:text-ink cursor-pointer"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeleteSub(sp.id)}
                            aria-label="Удалить абонемент"
                            className="grid h-8 w-8 place-items-center rounded-md text-ink-muted hover:bg-red-50 dark:hover:bg-red-950/30 hover:text-red-600 cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ) : null}

      {/* 3. STUDENTS TABLE */}
      {subTab === "students" ? (
        <section className="rounded-xl border border-line bg-surface overflow-hidden">
          <div className="border-b border-line px-6 py-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-ink">База учеников (CRM)</h2>
              <p className="text-xs text-ink-subtle">
                Контакты, статус, заметки и быстрый переход к оплатам каждого ученика.
              </p>
            </div>
            <Button variant="primary" size="sm" onClick={() => openStudentModal(null)}>
              <Plus className="h-4 w-4" />
              Новый ученик
            </Button>
          </div>
          {loading ? (
            <SkeletonRows count={4} />
          ) : filteredStudents.length === 0 ? (
            <EmptyState title="В этом потоке учеников пока нет" />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="border-b border-line bg-surface-subtle/50 text-xs text-ink-muted">
                  <tr>
                    <th className="px-6 py-3 text-left font-medium">Ученик</th>
                    <th className="px-4 py-3 text-left font-medium">Контакты</th>
                    <th className="px-4 py-3 text-left font-medium">Заметки</th>
                    <th className="px-4 py-3 text-right font-medium">Статус оплаты</th>
                    <th className="px-6 py-3 text-right font-medium">Действия</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {filteredStudents.map((st) => {
                    const ps = paymentByStudent.get(st.id) || null;
                    return (
                      <tr key={st.id} className="hover:bg-surface-subtle/40">
                        <td className="px-6 py-3.5 whitespace-nowrap">
                          <p className="font-medium text-ink">{st.full_name}</p>
                          <p className="text-[11px] text-ink-subtle">
                            {st.is_active ? "Активен" : "На паузе"} · с {formatDate(st.created_at)}
                          </p>
                        </td>
                        <td className="px-4 py-3.5 text-xs text-ink-muted whitespace-nowrap">
                          <p>{st.phone || "—"}</p>
                          <p className="text-ink-subtle">{st.email || ""}</p>
                        </td>
                        <td className="px-4 py-3.5 text-xs text-ink-muted max-w-[260px] truncate">
                          {st.notes || "—"}
                        </td>
                        <td className="px-4 py-3.5 text-right whitespace-nowrap">
                          <PaymentStatusButton
                            schedule={ps}
                            showLabel
                            onClick={() => {
                              if (ps) setEditingPs(ps);
                            }}
                          />
                        </td>
                        <td className="px-6 py-3.5 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => openStudentModal(st)}
                            aria-label="Редактировать ученика"
                            className="inline-grid h-8 w-8 place-items-center rounded-md text-ink-muted hover:bg-surface-subtle hover:text-ink cursor-pointer"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ) : null}

      {/* 4. ATTENDANCE MATRIX TABLE (Неделя / Месяц / Год · Абонемент | Дни | Статус) */}
      {subTab === "attendance" ? (
        crmLoading ? (
          <section className="rounded-xl border border-line bg-surface p-6">
            <SkeletonRows count={5} />
          </section>
        ) : (
          <AttendanceMatrix
            attendanceRows={filteredAttendance}
            paymentSchedules={filteredPayments}
            onMarkAttendance={handleMarkAttendance}
            onOpenPaymentSchedule={(ps) => setEditingPs(ps)}
          />
        )
      ) : null}

      {/* 5. LEADS & CRM NOTES */}
      {subTab === "leads" ? (
        <section className="rounded-xl border border-line bg-surface overflow-hidden">
          <div className="border-b border-line px-6 py-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-ink">Заявки и заметки CRM</h2>
              <p className="text-xs text-ink-subtle">
                Воронка обращений, пробные занятия, продления абонементов и даты следующего контакта.
              </p>
            </div>
            <Button variant="primary" size="sm" onClick={() => openLeadModal(null)}>
              <Plus className="h-4 w-4" />
              Новая заявка
            </Button>
          </div>
          {crmLoading ? (
            <SkeletonRows count={4} />
          ) : filteredLeads.length === 0 ? (
            <EmptyState title="Заявок в этом потоке пока нет" />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="border-b border-line bg-surface-subtle/50 text-xs text-ink-muted">
                  <tr>
                    <th className="px-6 py-3 text-left font-medium">Дата контакта</th>
                    <th className="px-4 py-3 text-left font-medium">Имя и контакт</th>
                    <th className="px-4 py-3 text-left font-medium">Тренер / абонемент</th>
                    <th className="px-4 py-3 text-left font-medium">Этап</th>
                    <th className="px-4 py-3 text-left font-medium">Заметка</th>
                    <th className="px-6 py-3 text-right font-medium">Действия</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {filteredLeads.map((ld) => (
                    <tr key={ld.id} className="hover:bg-surface-subtle/40 align-top">
                      <td className="px-6 py-3.5 font-mono text-xs tabular-nums text-ink-muted whitespace-nowrap">
                        {ld.next_contact_date
                          ? formatDate(ld.next_contact_date, { day: "numeric", month: "short", year: "numeric" })
                          : "—"}
                      </td>
                      <td className="px-4 py-3.5 whitespace-nowrap">
                        <p className="font-medium text-ink">{ld.full_name}</p>
                        <p className="text-xs text-ink-subtle">{ld.contact || "—"}</p>
                      </td>
                      <td className="px-4 py-3.5 text-xs">
                        <p className="font-medium text-ink">{ld.instructor_name}</p>
                        <p className="text-ink-subtle">{ld.subscription_title || "Без абонемента"}</p>
                      </td>
                      <td className={`px-4 py-3.5 text-xs font-medium whitespace-nowrap ${LEAD_STAGE_CLASSES[ld.stage]}`}>
                        {LEAD_STAGE_LABELS[ld.stage]}
                      </td>
                      <td className="px-4 py-3.5 text-xs text-ink-muted max-w-[260px]">
                        {ld.notes || "—"}
                      </td>
                      <td className="px-6 py-3.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => openLeadModal(ld)}
                            aria-label="Редактировать заявку"
                            className="grid h-8 w-8 place-items-center rounded-md text-ink-muted hover:bg-surface-subtle hover:text-ink cursor-pointer"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeleteLead(ld.id)}
                            aria-label="Удалить заявку"
                            className="grid h-8 w-8 place-items-center rounded-md text-ink-muted hover:bg-red-50 dark:hover:bg-red-950/30 hover:text-red-600 cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ) : null}

      {/* Payment Schedule edit modal */}
      <PaymentScheduleModal
        open={Boolean(editingPs)}
        schedule={editingPs}
        orgId={orgId}
        canEdit
        onClose={() => setEditingPs(null)}
        onSaved={() => void reloadAll()}
      />

      {/* Subscription Plan Create/Edit Modal */}
      <Modal
        open={subModalOpen}
        title={editingSub ? "Редактировать абонемент" : "Новый абонемент / группа"}
        onClose={() => setSubModalOpen(false)}
        wide
      >
        <form className="grid gap-4" onSubmit={handleSaveSub}>
          <Field label="Название абонемента">
            <Input value={subTitle} onChange={(e) => setSubTitle(e.target.value)} required placeholder="Абонемент «Утро» · 8 занятий" />
          </Field>
          <Field label="Описание программы и группы">
            <Textarea rows={3} value={subDesc} onChange={(e) => setSubDesc(e.target.value)} placeholder="Уровень подготовки, фокус практики, используемый инвентарь..." />
          </Field>
          <div className="grid sm:grid-cols-2 gap-3">
            <Field label="Тренер (поток)">
              <Select value={subInstructor} onChange={(e) => {
                setSubInstructor(e.target.value);
                const knownRoom = roomByTrainerId.get(e.target.value);
                if (knownRoom) setSubRoom(knownRoom);
              }}>
                <option value="">Общий поток</option>
                {trainers.map((t) => (
                  <option key={t.user.id} value={t.user.id}>{t.user.full_name}</option>
                ))}
              </Select>
            </Field>
            <Field label="Зал / студия">
              <Input value={subRoom} onChange={(e) => setSubRoom(e.target.value)} placeholder="Тихая студия / Зал света" />
            </Field>
          </div>
          <div className="grid sm:grid-cols-3 gap-3">
            <Field label="Занятий">
              <Input type="number" min={1} value={subSessions} onChange={(e) => setSubSessions(e.target.value)} className="font-mono tabular-nums" />
            </Field>
            <Field label="Срок, дней">
              <Input type="number" min={1} value={subDays} onChange={(e) => setSubDays(e.target.value)} className="font-mono tabular-nums" />
            </Field>
            <Field label="Цена, ₽">
              <Input type="number" min={0} value={subPrice} onChange={(e) => setSubPrice(e.target.value)} className="font-mono tabular-nums" />
            </Field>
          </div>
          <label className="inline-flex items-center gap-2 text-xs text-ink-muted cursor-pointer">
            <input type="checkbox" checked={subActive} onChange={(e) => setSubActive(e.target.checked)} className="h-4 w-4 accent-[#1f4a3a]" />
            Абонемент активен для записи
          </label>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setSubModalOpen(false)}>Отмена</Button>
            <Button type="submit" variant="primary" loading={subBusy}>Сохранить в PostgreSQL</Button>
          </div>
        </form>
      </Modal>

      {/* Student Create/Edit Modal */}
      <Modal
        open={stModalOpen}
        title={editingStudent ? "Карточка ученика" : "Новый ученик"}
        onClose={() => setStModalOpen(false)}
      >
        <form className="grid gap-4" onSubmit={handleSaveStudent}>
          <Field label="ФИО">
            <Input value={stName} onChange={(e) => setStName(e.target.value)} required />
          </Field>
          <div className="grid sm:grid-cols-2 gap-3">
            <Field label="Телефон">
              <Input value={stPhone} onChange={(e) => setStPhone(e.target.value)} placeholder="+7 999 000-00-00" />
            </Field>
            <Field label="Email">
              <Input type="email" value={stEmail} onChange={(e) => setStEmail(e.target.value)} placeholder="student@example.com" />
            </Field>
          </div>
          <Field label="Заметки">
            <Textarea rows={3} value={stNotes} onChange={(e) => setStNotes(e.target.value)} />
          </Field>
          <label className="inline-flex items-center gap-2 text-xs text-ink-muted cursor-pointer">
            <input type="checkbox" checked={stActive} onChange={(e) => setStActive(e.target.checked)} className="h-4 w-4 accent-[#1f4a3a]" />
            Активный ученик
          </label>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setStModalOpen(false)}>Отмена</Button>
            <Button type="submit" variant="primary" loading={stBusy}>Сохранить</Button>
          </div>
        </form>
      </Modal>

      {/* Lead Create/Edit Modal */}
      <Modal
        open={leadModalOpen}
        title={editingLead ? "Редактировать заявку" : "Новая заявка CRM"}
        onClose={() => setLeadModalOpen(false)}
      >
        <form className="grid gap-4" onSubmit={handleSaveLead}>
          <div className="grid sm:grid-cols-2 gap-3">
            <Field label="Имя">
              <Input value={ldName} onChange={(e) => setLdName(e.target.value)} required />
            </Field>
            <Field label="Контакт">
              <Input value={ldContact} onChange={(e) => setLdContact(e.target.value)} placeholder="+7... или @telegram" />
            </Field>
          </div>
          <div className="grid sm:grid-cols-2 gap-3">
            <Field label="Тренер (поток)">
              <Select value={ldInstructor} onChange={(e) => setLdInstructor(e.target.value)}>
                <option value="">Общий поток</option>
                {trainers.map((t) => (
                  <option key={t.user.id} value={t.user.id}>{t.user.full_name}</option>
                ))}
              </Select>
            </Field>
            <Field label="Абонемент / группа">
              <Select value={ldSubPlan} onChange={(e) => setLdSubPlan(e.target.value)}>
                <option value="">Не выбран</option>
                {subscriptions.map((sp) => (
                  <option key={sp.id} value={sp.id}>{sp.title}</option>
                ))}
              </Select>
            </Field>
          </div>
          <div className="grid sm:grid-cols-2 gap-3">
            <Field label="Этап">
              <Select value={ldStage} onChange={(e) => setLdStage(e.target.value as CrmLead["stage"])}>
                {Object.entries(LEAD_STAGE_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>{v}</option>
                ))}
              </Select>
            </Field>
            <Field label="Дата контакта">
              <Input type="date" value={ldNextDate} onChange={(e) => setLdNextDate(e.target.value)} className="font-mono" />
            </Field>
          </div>
          <Field label="Заметка">
            <Textarea rows={3} value={ldNotes} onChange={(e) => setLdNotes(e.target.value)} />
          </Field>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setLeadModalOpen(false)}>Отмена</Button>
            <Button type="submit" variant="primary" loading={ldBusy}>Сохранить</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
