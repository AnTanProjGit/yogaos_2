import { useMemo, useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { addDaysIso, formatDate, formatDateTime, formatRubles, formatTime } from "../lib/format";
import type { AttendanceRow, PaymentSchedule, Student } from "../types";
import { Button, EmptyState, ErrorBanner, Field, Input, Modal, SegmentedTabs, Select } from "./ui";

type Period = "week" | "month";
type Tone = "blue" | "green" | "yellow" | "orange" | "red" | "amber" | "neutral";

const TONES: Record<Tone, string> = {
  blue: "bg-blue-100 text-blue-900 dark:bg-blue-950 dark:text-blue-200",
  green: "bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200",
  yellow: "bg-yellow-100 text-yellow-900 dark:bg-yellow-950 dark:text-yellow-200",
  orange: "bg-orange-200 text-orange-950 dark:bg-orange-950 dark:text-orange-200",
  red: "bg-red-100 text-red-900 dark:bg-red-950 dark:text-red-200",
  amber: "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200",
  neutral: "bg-surface-subtle text-ink",
};

interface CalendarEvent {
  id: string;
  studentId: string;
  name: string;
  date: string | null;
  type: string;
  tone: Tone;
  label: string;
  details: string;
  onOpen: () => void;
}

export function dateKey(value: string | Date | null | undefined, timezone: string): string | null {
  if (!value) return null;
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) return null;
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit",
  }).format(date);
}

function utcDate(value: string) {
  return new Date(`${value}T12:00:00Z`);
}

function periodDates(anchor: string, period: Period): string[] {
  const date = utcDate(anchor);
  if (period === "week") {
    const monday = addDaysIso(anchor, -((date.getUTCDay() + 6) % 7));
    return Array.from({ length: 7 }, (_, index) => addDaysIso(monday, index));
  }
  const first = `${anchor.slice(0, 7)}-01`;
  const count = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
  return Array.from({ length: count }, (_, index) => addDaysIso(first, index));
}

function calendarLabel(day: string, options: Intl.DateTimeFormatOptions) {
  return formatDate(utcDate(day), options, "UTC");
}

function CrmCalendar({
  title, students, events, timezone, types, headerAction, onAdd, compact = false,
}: {
  title: string;
  students: Student[];
  events: CalendarEvent[];
  timezone: string;
  types: Record<string, string>;
  headerAction?: ReactNode;
  onAdd?: (studentId: string, day: string) => void;
  compact?: boolean;
}) {
  const today = dateKey(new Date(), timezone)!;
  const [anchor, setAnchor] = useState(today);
  const [period, setPeriod] = useState<Period>("month");
  const [eventType, setEventType] = useState("");
  const [query, setQuery] = useState("");
  const [onlyWithEvents, setOnlyWithEvents] = useState(false);
  const days = useMemo(() => periodDates(anchor, period), [anchor, period]);
  const first = days[0];
  const last = days[days.length - 1];
  const rangeLabel = period === "week"
    ? `${calendarLabel(first, { day: "numeric", month: "short" })} – ${calendarLabel(last, { day: "numeric", month: "short", year: "numeric" })}`
    : new Intl.DateTimeFormat("ru-RU", { month: "long", year: "numeric", timeZone: "UTC" }).format(utcDate(first));

  const { rows, undated } = useMemo(() => {
    const names = new Map(students.map((student) => [student.id, student.full_name]));
    const cells = new Map<string, Map<string | null, CalendarEvent[]>>();
    let undated = false;
    for (const event of events) {
      names.set(event.studentId, names.get(event.studentId) || event.name);
      if (eventType && event.type !== eventType) continue;
      if (event.date && (event.date < first || event.date > last)) continue;
      const buckets = cells.get(event.studentId) || new Map();
      const items = buckets.get(event.date) || [];
      items.push(event);
      buckets.set(event.date, items);
      cells.set(event.studentId, buckets);
      if (!event.date) undated = true;
    }
    const search = query.trim().toLocaleLowerCase("ru");
    return {
      rows: [...names].map(([id, name]) => ({ id, name, cells: cells.get(id) }))
        .filter((row) => row.name.toLocaleLowerCase("ru").includes(search) && (!onlyWithEvents || row.cells?.size))
        .sort((a, b) => a.name.localeCompare(b.name, "ru")),
      undated,
    };
  }, [students, events, eventType, first, last, onlyWithEvents, query]);

  function shift(delta: number) {
    if (period === "week") setAnchor(addDaysIso(anchor, delta * 7));
    else {
      const current = utcDate(first);
      current.setUTCMonth(current.getUTCMonth() + delta);
      setAnchor(current.toISOString().slice(0, 10));
    }
  }

  return (
    <section className="overflow-hidden rounded-xl border border-line bg-surface">
      <div className="space-y-3 border-b border-line px-4 py-4 sm:px-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-ink">{title}</h2>
          {headerAction}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" onClick={() => shift(-1)} aria-label="Предыдущий период"><ChevronLeft className="h-4 w-4" /></Button>
          <span className="min-w-[7rem] text-center text-xs font-medium capitalize text-ink" aria-live="polite">{rangeLabel}</span>
          <Button size="sm" onClick={() => shift(1)} aria-label="Следующий период"><ChevronRight className="h-4 w-4" /></Button>
          <Button size="sm" onClick={() => setAnchor(today)}>Сегодня</Button>
          <Input type="date" aria-label="Перейти к дате" className="h-9 w-auto text-xs" value={anchor}
            onChange={(e) => { if (e.target.value) setAnchor(e.target.value); }} />
          <SegmentedTabs value={period} onChange={setPeriod} ariaLabel="Период календаря"
            options={[{ value: "week", label: "Неделя" }, { value: "month", label: "Месяц" }]} />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Input className="h-9 max-w-56 text-xs" placeholder="Поиск ученика" aria-label="Поиск ученика" value={query} onChange={(e) => setQuery(e.target.value)} />
          <Select className="h-9 w-auto text-xs" aria-label="Тип записи" value={eventType} onChange={(e) => setEventType(e.target.value)}>
            <option value="">Все типы</option>
            {Object.entries(types).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </Select>
          <label className="flex items-center gap-2 px-2 text-xs text-ink-muted">
            <input type="checkbox" checked={onlyWithEvents} onChange={(e) => setOnlyWithEvents(e.target.checked)} className="accent-[#1f4a3a]" />
            Только с записями
          </label>
        </div>
      </div>
      {rows.length ? (
        <div className="max-h-[70vh] overflow-auto">
          <table aria-label={title} className={`${compact ? "w-max" : "w-full"} border-separate border-spacing-0 text-xs tabular-nums`}>
            <thead className="sticky top-0 z-20">
              <tr>
                <th scope="col" className="sticky left-0 z-10 border-b border-r border-line bg-surface px-3 py-3 text-left">Ученик</th>
                {days.map((day) => (
                  <th key={day} scope="col" data-date={day} title={calendarLabel(day, { weekday: "long", year: "numeric", month: "long", day: "numeric" })}
                    className={`${compact ? "w-7 min-w-7 px-0.5" : "min-w-[5.25rem] px-2"} border-b border-r border-line py-2 text-center ${day === today ? "bg-accent-soft text-accent-ink" : "bg-surface-subtle text-ink-muted"}`}>
                    <span className="block capitalize">{new Intl.DateTimeFormat("ru-RU", { weekday: "short", timeZone: "UTC" }).format(utcDate(day))}</span>
                    <span className="block font-semibold">{compact ? Number(day.slice(-2)) : calendarLabel(day, { day: "numeric", month: "numeric" })}</span>
                  </th>
                ))}
                {undated ? <th scope="col" className="min-w-24 border-b border-line bg-surface-subtle px-2 py-2 text-ink-muted">Без даты</th> : null}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id} className="group">
                  <th scope="row" className="sticky left-0 z-10 min-w-32 max-w-48 break-words border-b border-r border-line bg-surface px-3 py-3 text-left align-top font-medium text-ink">
                    {row.name}
                  </th>
                  {[...days, ...(undated ? [null] : [])].map((day) => {
                    const entries = row.cells?.get(day);
                    const cellBackground = compact && entries?.length === 1 ? TONES[entries[0].tone]
                      : day === today ? "bg-accent-soft/30" : "group-hover:bg-surface-subtle/50";
                    return (
                      <td key={day || "undated"} className={`border-b border-r border-line ${compact ? "p-0 align-middle" : "p-1 align-top"} ${cellBackground}`}>
                        {entries?.length ? (
                          <div className={compact ? "grid gap-px" : "grid gap-1"}>
                            {entries.map((event) => (
                              <button type="button" key={event.id} onClick={event.onOpen} title={event.details}
                                aria-label={`${row.name}, ${event.details}`}
                                className={`w-full text-center text-[11px] font-medium hover:ring-1 hover:ring-inset hover:ring-accent-ink ${compact ? "min-h-7" : "rounded-md px-1.5 py-1"} ${TONES[event.tone]}`}>
                                {event.label}
                              </button>
                            ))}
                          </div>
                        ) : onAdd && day && !eventType ? (
                          <button type="button" onClick={() => onAdd(row.id, day)}
                            aria-label={`Добавить платёж для ${row.name} на ${calendarLabel(day, { year: "numeric" })}`}
                            className="grid h-7 w-full place-items-center rounded text-ink-subtle hover:bg-accent-soft hover:text-accent-ink">
                            <Plus className="h-3 w-3" aria-hidden="true" />
                          </button>
                        ) : <span aria-hidden="true" className="block min-h-7 text-center leading-7 text-ink-subtle">·</span>}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <EmptyState title="Нет учеников для этой выборки" />}
    </section>
  );
}

const PAYMENT_TYPES = {
  paid: "Оплачено", partial: "Частично", unpaid: "К оплате", reported: "На проверке", overdue: "Просрочено",
};

export function PaymentsCalendar({
  students, schedules, timezone, onOpen, onAdd, headerAction,
}: {
  students: Student[];
  schedules: PaymentSchedule[];
  timezone: string;
  onOpen: (schedule: PaymentSchedule) => void;
  onAdd: (studentId: string, day: string) => void;
  headerAction: ReactNode;
}) {
  const today = dateKey(new Date(), timezone)!;
  const events = useMemo(() => schedules.flatMap((schedule) => {
    const pieces = schedule.installments.length ? schedule.installments.map((entry) => ({
      id: entry.id, due: entry.due_date, amount: entry.amount_minor,
      type: entry.status === "pending" ? "unpaid" : entry.status, note: entry.note,
    })) : [{
      id: "due", due: schedule.due_date, amount: schedule.net_amount_minor,
      type: schedule.payment_status, note: schedule.notes,
    }];
    return pieces.map((piece): CalendarEvent => {
      const date = dateKey(piece.due, timezone);
      const reported = schedule.payment_status === "reported" && piece.type !== "paid";
      const overdue = (piece.type === "unpaid" || piece.type === "partial") && date && date < today;
      const type = reported ? "reported" : overdue ? "overdue" : piece.type;
      return {
        id: `${schedule.id}:${piece.id}`, studentId: schedule.student_id, name: schedule.student_name || "Ученик", date,
        type, tone: type === "paid" ? "green" : type === "overdue" ? "red" : "amber",
        label: formatRubles(piece.amount),
        details: [schedule.title, PAYMENT_TYPES[type as keyof typeof PAYMENT_TYPES], formatRubles(piece.amount), piece.note].filter(Boolean).join(" · "),
        onOpen: () => onOpen(schedule),
      };
    });
  }), [schedules, timezone, today, onOpen]);

  return <CrmCalendar title="Календарь платежей" students={students} events={events} timezone={timezone}
    types={PAYMENT_TYPES} headerAction={headerAction} onAdd={onAdd} />;
}

const ATTENDANCE_TYPES = {
  booked: "Записан", confirmed: "Подтвердил участие", debt: "Долг",
  present: "Был", absent: "Не был", waitlisted: "Лист ожидания", cancelled: "Отменено",
};

const ATTENDANCE_TONES: Record<Exclude<keyof typeof ATTENDANCE_TYPES, "debt">, Tone> = {
  booked: "blue", confirmed: "green", present: "green",
  absent: "neutral", waitlisted: "amber", cancelled: "neutral",
};

const DEBT_LEVELS = [
  { maxDays: 3, tone: "yellow", label: "Долг 1–3 дн." },
  { maxDays: 7, tone: "orange", label: "Долг 4–7 дн." },
  { maxDays: 10, tone: "red", label: "Долг от 8 дн." },
] as const;

function overdueDays(payment: PaymentSchedule | null, today: string, timezone: string): number {
  if (!payment || payment.debt_minor <= 0) return 0;
  const unpaidDates = payment.installments
    .filter((entry) => entry.status !== "paid" && entry.amount_minor > 0)
    .map((entry) => dateKey(entry.due_date, timezone))
    .filter((date) => date !== null);
  const due = unpaidDates.sort()[0] ?? dateKey(payment.due_date, timezone);
  return due && due < today ? (utcDate(today).getTime() - utcDate(due).getTime()) / 86_400_000 : 0;
}

export function AttendanceCalendar({
  students, rows, timezone, onMark, onOpenPayment,
}: {
  students: Student[];
  rows: AttendanceRow[];
  timezone: string;
  onMark: (row: AttendanceRow, value: AttendanceRow["attendance"]) => Promise<void>;
  onOpenPayment: (schedule: PaymentSchedule) => void;
}) {
  const [selected, setSelected] = useState<AttendanceRow | null>(null);
  const [value, setValue] = useState<AttendanceRow["attendance"]>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const today = dateKey(new Date(), timezone)!;
  const events = useMemo(() => rows.map((row): CalendarEvent => {
    const bookingType = row.booking_status === "confirmed" && !row.confirmed_at ? "booked" : row.booking_status;
    const status = row.attendance || bookingType;
    const lateDays = row.booking_status === "confirmed" ? overdueDays(row.payment_schedule, today, timezone) : 0;
    const debtLevel = lateDays ? DEBT_LEVELS.find((level) => Math.min(lateDays, 10) <= level.maxDays) : undefined;
    const type = debtLevel ? "debt" : status;
    const details = [row.schedule_title, formatTime(row.starts_at, timezone), row.instructor_name, ATTENDANCE_TYPES[status]];
    if (debtLevel && row.payment_schedule) {
      details.push(`Долг ${formatRubles(row.payment_schedule.debt_minor)} · просрочка ${lateDays} дн.`);
    }
    return {
      id: row.booking_id, studentId: row.student_id, name: row.student_name,
      date: dateKey(row.starts_at, timezone), type,
      tone: debtLevel?.tone ?? ATTENDANCE_TONES[status],
      label: ATTENDANCE_TYPES[type][0],
      details: details.join(" · "),
      onOpen: () => {
        setSelected(row);
        setValue(row.attendance);
        setError("");
      },
    };
  }), [rows, timezone, today]);

  async function submit() {
    if (!selected || saving) return;
    setSaving(true);
    setError("");
    try {
      await onMark(selected, value);
      setSelected(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось сохранить посещение.");
    } finally {
      setSaving(false);
    }
  }

  const editable = selected?.booking_status === "confirmed" && Date.parse(selected.starts_at) <= Date.now();
  return (
    <>
      <CrmCalendar title="Календарь посещений" students={students} events={events} timezone={timezone} types={ATTENDANCE_TYPES} compact
        headerAction={
          <ul aria-label="Обозначения" className="flex flex-wrap gap-1.5 text-[11px]">
            <li className={`rounded px-1.5 py-0.5 ${TONES.blue}`}>З · Записан</li>
            <li className={`rounded px-1.5 py-0.5 ${TONES.green}`}>П · Подтвердил участие</li>
            {DEBT_LEVELS.map(({ tone, label }) => <li key={tone} className={`rounded px-1.5 py-0.5 ${TONES[tone]}`}>Д · {label}</li>)}
          </ul>
        } />
      {selected ? <Modal open onClose={() => { if (!saving) setSelected(null); }} title={selected.schedule_title}
        description={`${selected.student_name} · ${formatDateTime(selected.starts_at, timezone)} · ${selected.instructor_name}`}>
        <form className="grid gap-4" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
          {editable ? <Field label="Посещение">
            <Select value={value || ""} onChange={(e) => setValue((e.target.value || null) as AttendanceRow["attendance"])}>
              <option value="">Без отметки</option>
              <option value="present">Был</option>
              <option value="absent">Не был</option>
            </Select>
          </Field> : <p className="text-sm text-ink-muted">
            {ATTENDANCE_TYPES[selected.booking_status === "confirmed" && !selected.confirmed_at ? "booked" : selected.booking_status]}
          </p>}
          {error ? <ErrorBanner message={error} /> : null}
          <div className="flex flex-wrap justify-end gap-2">
            {selected.payment_schedule ? <Button onClick={() => {
              onOpenPayment(selected.payment_schedule!);
              setSelected(null);
            }}>График оплаты</Button> : null}
            {editable ? <Button type="submit" variant="primary" loading={saving}>Сохранить</Button> : null}
          </div>
        </form>
      </Modal> : null}
    </>
  );
}
