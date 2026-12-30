import React, { useMemo, useState } from "react";
import { Check, ChevronLeft, ChevronRight, X } from "lucide-react";
import { formatDate, formatTime } from "../lib/format";
import type { AttendanceRow, PaymentSchedule } from "../types";
import { PaymentStatusButton } from "./PaymentStatus";
import { Button, EmptyState, SegmentedTabs } from "./ui";

type PeriodMode = "week" | "month" | "year";

const SHORT_WEEKDAYS = ["Вс", "Пн", "Вт", "Ср", "Чт", "Пт", "Сб"];
const SHORT_MONTHS = ["Янв", "Фев", "Мар", "Апр", "Май", "Июн", "Июл", "Авг", "Сен", "Окт", "Ноя", "Дек"];

function isoDateKey(dt: Date): string {
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, "0");
  const d = String(dt.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function startOfWeekMon(date: Date): Date {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const day = d.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  d.setDate(d.getDate() + diff);
  return d;
}

interface ColumnDef {
  key: string;
  label: string;
  subLabel?: string;
  isToday: boolean;
  isWeekend?: boolean;
}

interface MatrixRow {
  rowKey: string;
  studentId: string;
  studentName: string;
  subscriptionTitle: string;
  instructorMeta: string;
  paymentSchedule: PaymentSchedule | null;
  bookingsByBucket: Map<string, AttendanceRow[]>;
  presentCount: number;
  absentCount: number;
  totalCount: number;
}

export function AttendanceMatrix({
  attendanceRows,
  paymentSchedules,
  onMarkAttendance,
  onOpenPaymentSchedule,
}: {
  attendanceRows: AttendanceRow[];
  paymentSchedules: PaymentSchedule[];
  onMarkAttendance: (row: AttendanceRow, value: "present" | "absent" | null) => Promise<void>;
  onOpenPaymentSchedule: (ps: PaymentSchedule) => void;
}) {
  const [period, setPeriod] = useState<PeriodMode>("week");
  const [anchor, setAnchor] = useState<Date>(() => new Date());
  const [viewMode, setViewMode] = useState<"matrix" | "list">("matrix");

  const todayKey = useMemo(() => isoDateKey(new Date()), []);
  const currentMonthKey = useMemo(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  }, []);

  const { columns, rangeLabel, bucketForDate, inRange } = useMemo(() => {
    if (period === "week") {
      const start = startOfWeekMon(anchor);
      const cols: ColumnDef[] = [];
      for (let i = 0; i < 7; i++) {
        const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
        const key = isoDateKey(d);
        const wd = d.getDay();
        cols.push({
          key,
          label: SHORT_WEEKDAYS[wd],
          subLabel: String(d.getDate()),
          isToday: key === todayKey,
          isWeekend: wd === 0 || wd === 6,
        });
      }
      const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 6);
      const lbl = `${start.toLocaleDateString("ru-RU", { day: "numeric", month: "short" })} – ${end.toLocaleDateString("ru-RU", { day: "numeric", month: "short", year: "numeric" })}`;
      const startMs = start.getTime();
      const endMs = new Date(end.getFullYear(), end.getMonth(), end.getDate(), 23, 59, 59, 999).getTime();
      return {
        columns: cols,
        rangeLabel: lbl,
        bucketForDate: (d: Date) => isoDateKey(d),
        inRange: (ms: number) => ms >= startMs && ms <= endMs,
      };
    }

    if (period === "month") {
      const y = anchor.getFullYear();
      const m = anchor.getMonth();
      const daysInMonth = new Date(y, m + 1, 0).getDate();
      const cols: ColumnDef[] = [];
      for (let day = 1; day <= daysInMonth; day++) {
        const d = new Date(y, m, day);
        const key = isoDateKey(d);
        const wd = d.getDay();
        cols.push({
          key,
          label: String(day),
          subLabel: SHORT_WEEKDAYS[wd],
          isToday: key === todayKey,
          isWeekend: wd === 0 || wd === 6,
        });
      }
      const lbl = anchor.toLocaleDateString("ru-RU", { month: "long", year: "numeric" });
      const startMs = new Date(y, m, 1).getTime();
      const endMs = new Date(y, m, daysInMonth, 23, 59, 59, 999).getTime();
      return {
        columns: cols,
        rangeLabel: lbl,
        bucketForDate: (d: Date) => isoDateKey(d),
        inRange: (ms: number) => ms >= startMs && ms <= endMs,
      };
    }

    // Year mode: 12 monthly columns
    const y = anchor.getFullYear();
    const cols: ColumnDef[] = SHORT_MONTHS.map((name, idx) => {
      const key = `${y}-${String(idx + 1).padStart(2, "0")}`;
      return {
        key,
        label: name,
        isToday: key === currentMonthKey,
      };
    });
    const startMs = new Date(y, 0, 1).getTime();
    const endMs = new Date(y, 11, 31, 23, 59, 59, 999).getTime();
    return {
      columns: cols,
      rangeLabel: `${y} год`,
      bucketForDate: (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`,
      inRange: (ms: number) => ms >= startMs && ms <= endMs,
    };
  }, [period, anchor, todayKey, currentMonthKey]);

  function shiftPeriod(delta: number) {
    setAnchor((prev) => {
      const d = new Date(prev);
      if (period === "week") d.setDate(d.getDate() + delta * 7);
      else if (period === "month") d.setMonth(d.getMonth() + delta);
      else d.setFullYear(d.getFullYear() + delta);
      return d;
    });
  }

  const rows: MatrixRow[] = useMemo(() => {
    const byStudent = new Map<string, MatrixRow>();

    // Seed rows from payment schedules so subscriptions always appear even if 0 classes in period
    for (const ps of paymentSchedules) {
      const existing = byStudent.get(ps.student_id);
      const subTitle = ps.subscription_title || ps.title || "Без абонемента";
      const meta = [ps.instructor_name].filter(Boolean).join(" · ");
      if (!existing) {
        byStudent.set(ps.student_id, {
          rowKey: ps.student_id,
          studentId: ps.student_id,
          studentName: ps.student_name || "Ученик",
          subscriptionTitle: subTitle,
          instructorMeta: meta,
          paymentSchedule: ps,
          bookingsByBucket: new Map(),
          presentCount: 0,
          absentCount: 0,
          totalCount: 0,
        });
      }
    }

    // Merge attendance rows
    for (const r of attendanceRows) {
      let row = byStudent.get(r.student_id);
      if (!row) {
        row = {
          rowKey: r.student_id,
          studentId: r.student_id,
          studentName: r.student_name,
          subscriptionTitle: r.payment_schedule?.subscription_title || r.payment_schedule?.title || r.schedule_title,
          instructorMeta: `${r.instructor_name} · ${r.room}`,
          paymentSchedule: r.payment_schedule,
          bookingsByBucket: new Map(),
          presentCount: 0,
          absentCount: 0,
          totalCount: 0,
        };
        byStudent.set(r.student_id, row);
      } else if (!row.instructorMeta) {
        row.instructorMeta = `${r.instructor_name} · ${r.room}`;
      }
      if (!row.paymentSchedule && r.payment_schedule) {
        row.paymentSchedule = r.payment_schedule;
        row.subscriptionTitle = r.payment_schedule.subscription_title || r.payment_schedule.title || row.subscriptionTitle;
      }

      const ms = Date.parse(r.starts_at);
      if (!Number.isFinite(ms) || !inRange(ms)) continue;
      const bucket = bucketForDate(new Date(ms));
      const list = row.bookingsByBucket.get(bucket) || [];
      list.push(r);
      row.bookingsByBucket.set(bucket, list);
      if (r.booking_status !== "cancelled") {
        row.totalCount += 1;
        if (r.attendance === "present") row.presentCount += 1;
        else if (r.attendance === "absent") row.absentCount += 1;
      }
    }

    return [...byStudent.values()].sort((a, b) => a.studentName.localeCompare(b.studentName, "ru"));
  }, [attendanceRows, paymentSchedules, inRange, bucketForDate]);

  async function cycleCellAttendance(item: AttendanceRow) {
    if (item.booking_status !== "confirmed") return;
    const next: "present" | "absent" | null =
      item.attendance === null ? "present" : item.attendance === "present" ? "absent" : null;
    await onMarkAttendance(item, next);
  }

  return (
    <section className="rounded-xl border border-line bg-surface overflow-hidden">
      {/* Header with Week / Month / Year selector */}
      <div className="border-b border-line px-5 py-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-ink">График-таблица посещений</h2>
            <p className="text-xs text-ink-subtle">
              Столбцы: абонемент, дни и статус. Нажмите на отметку дня, чтобы переключить присутствие в PostgreSQL.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <SegmentedTabs
              value={period}
              onChange={(v) => setPeriod(v as PeriodMode)}
              ariaLabel="Период выборки посещений"
              options={[
                { value: "week", label: "Неделя" },
                { value: "month", label: "Месяц" },
                { value: "year", label: "Год" },
              ]}
            />
            <SegmentedTabs
              value={viewMode}
              onChange={(v) => setViewMode(v as "matrix" | "list")}
              ariaLabel="Вид таблицы"
              options={[
                { value: "matrix", label: "Таблица" },
                { value: "list", label: "Журнал" },
              ]}
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex items-center rounded-lg border border-line bg-canvas">
            <button
              type="button"
              onClick={() => shiftPeriod(-1)}
              aria-label="Предыдущий период"
              className="grid h-8 w-8 place-items-center text-ink-muted hover:text-ink cursor-pointer"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => setAnchor(new Date())}
              className="h-8 px-2.5 text-xs font-medium text-ink hover:bg-surface-subtle border-x border-line cursor-pointer"
            >
              Сегодня
            </button>
            <button
              type="button"
              onClick={() => shiftPeriod(1)}
              aria-label="Следующий период"
              className="grid h-8 w-8 place-items-center text-ink-muted hover:text-ink cursor-pointer"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>

          <span className="text-xs font-semibold text-ink capitalize">{rangeLabel}</span>

          <div className="flex items-center gap-3 text-[11px] text-ink-muted">
            <span className="inline-flex items-center gap-1">
              <span className="inline-grid h-4 w-4 place-items-center rounded bg-emerald-600 text-white">
                <Check className="h-2.5 w-2.5" />
              </span>
              Был
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="inline-grid h-4 w-4 place-items-center rounded bg-red-600 text-white">
                <X className="h-2.5 w-2.5" />
              </span>
              Не был
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="inline-block h-2.5 w-2.5 rounded-full bg-amber-400" />
              Записан
            </span>
          </div>
        </div>
      </div>

      {/* MATRIX VIEW */}
      {viewMode === "matrix" ? (
        rows.length === 0 ? (
          <EmptyState title="Нет данных по посещениям за выбранный период" />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr className="border-b border-line bg-surface-subtle/60 text-ink-muted">
                  <th
                    rowSpan={2}
                    className="sticky left-0 z-10 min-w-[210px] border-r border-line bg-surface-subtle px-4 py-2.5 text-left font-semibold text-ink"
                  >
                    Абонемент
                  </th>
                  <th
                    colSpan={columns.length}
                    className="border-b border-line px-2 py-1.5 text-center text-[11px] font-semibold uppercase tracking-wide text-ink-muted"
                  >
                    {period === "year" ? "Дни / месяцы" : "Дни"}
                  </th>
                  <th
                    rowSpan={2}
                    className="sticky right-0 z-10 min-w-[130px] border-l border-line bg-surface-subtle px-4 py-2.5 text-right font-semibold text-ink"
                  >
                    Статус
                  </th>
                </tr>
                <tr className="border-b border-line bg-surface-subtle/40 text-ink-muted">
                  {columns.map((col) => (
                    <th
                      key={col.key}
                      className={`px-1 py-1.5 text-center font-mono tabular-nums border-r border-line/50 last:border-r-0 ${
                        period === "month" ? "min-w-[30px]" : period === "year" ? "min-w-[52px]" : "min-w-[58px]"
                      } ${
                        col.isToday
                          ? "bg-accent-soft text-accent-ink font-semibold"
                          : col.isWeekend
                            ? "bg-canvas/70 text-ink-subtle"
                            : ""
                      }`}
                    >
                      <div className="leading-tight">{col.label}</div>
                      {col.subLabel ? (
                        <div className="text-[10px] opacity-75 leading-tight">{col.subLabel}</div>
                      ) : null}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {rows.map((row) => (
                  <tr key={row.rowKey} className="hover:bg-surface-subtle/30">
                    <td className="sticky left-0 z-10 border-r border-line bg-surface px-4 py-2.5">
                      <p className="font-semibold text-ink truncate max-w-[200px]" title={row.subscriptionTitle}>
                        {row.subscriptionTitle}
                      </p>
                      <p className="text-[11px] text-ink-muted truncate max-w-[200px]">
                        {row.studentName}
                        {row.instructorMeta ? ` · ${row.instructorMeta}` : ""}
                      </p>
                    </td>

                    {columns.map((col) => {
                      const items = row.bookingsByBucket.get(col.key) || [];
                      if (period === "year") {
                        const pres = items.filter((i) => i.attendance === "present").length;
                        const abs = items.filter((i) => i.attendance === "absent").length;
                        return (
                          <td
                            key={col.key}
                            className={`px-1 py-2 text-center border-r border-line/40 last:border-r-0 font-mono tabular-nums ${
                              col.isToday ? "bg-accent-soft/30" : ""
                            }`}
                          >
                            {items.length === 0 ? (
                              <span className="text-ink-subtle/40">·</span>
                            ) : (
                              <span
                                title={`Был: ${pres}, Не был: ${abs}, Всего записей: ${items.length}`}
                                className={`inline-block rounded px-1.5 py-0.5 text-[11px] font-medium ${
                                  pres > 0 && abs === 0
                                    ? "bg-emerald-600/15 text-emerald-700 dark:text-emerald-400"
                                    : abs > 0
                                      ? "bg-red-600/15 text-red-700 dark:text-red-400"
                                      : "bg-amber-500/15 text-amber-700 dark:text-amber-400"
                                }`}
                              >
                                {pres}/{items.length}
                              </span>
                            )}
                          </td>
                        );
                      }

                      // Day cell (Week / Month)
                      return (
                        <td
                          key={col.key}
                          className={`px-0.5 py-1.5 text-center border-r border-line/40 last:border-r-0 ${
                            col.isToday
                              ? "bg-accent-soft/30"
                              : col.isWeekend
                                ? "bg-canvas/40"
                                : ""
                          }`}
                        >
                          {items.length === 0 ? (
                            <span className="text-ink-subtle/30">—</span>
                          ) : (
                            <div className="inline-flex items-center justify-center gap-0.5">
                              {items.map((item) => {
                                const tip = `${item.student_name} · ${item.schedule_title} · ${formatTime(item.starts_at, item.timezone)} (${item.attendance === "present" ? "Был" : item.attendance === "absent" ? "Не был" : "Записан — нажмите для отметки"})`;
                                if (item.booking_status !== "confirmed") {
                                  return (
                                    <span
                                      key={item.booking_id}
                                      title={`${tip} · ${item.booking_status === "waitlisted" ? "Очередь" : "Отменено"}`}
                                      className="inline-block h-2 w-2 rounded-full bg-ink-subtle/40"
                                    />
                                  );
                                }
                                return (
                                  <button
                                    key={item.booking_id}
                                    type="button"
                                    title={tip}
                                    onClick={() => void cycleCellAttendance(item)}
                                    className={`inline-grid h-5 w-5 place-items-center rounded cursor-pointer transition-colors ${
                                      item.attendance === "present"
                                        ? "bg-emerald-600 text-white hover:bg-emerald-700"
                                        : item.attendance === "absent"
                                          ? "bg-red-600 text-white hover:bg-red-700"
                                          : "border border-amber-400 bg-amber-400/20 text-amber-700 dark:text-amber-300 hover:bg-amber-400/40"
                                    }`}
                                  >
                                    {item.attendance === "present" ? (
                                      <Check className="h-3 w-3" />
                                    ) : item.attendance === "absent" ? (
                                      <X className="h-3 w-3" />
                                    ) : (
                                      <span className="h-1.5 w-1.5 rounded-full bg-current" />
                                    )}
                                  </button>
                                );
                              })}
                            </div>
                          )}
                        </td>
                      );
                    })}

                    <td className="sticky right-0 z-10 border-l border-line bg-surface px-4 py-2.5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center justify-end gap-2">
                        <span className="font-mono text-[11px] tabular-nums text-ink-muted" title="Был / всего занятий за период">
                          {row.presentCount}/{row.totalCount}
                        </span>
                        <PaymentStatusButton
                          schedule={row.paymentSchedule}
                          onClick={() => {
                            if (row.paymentSchedule) onOpenPaymentSchedule(row.paymentSchedule);
                          }}
                        />
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      ) : (
        /* CHRONOLOGICAL LOG VIEW */
        attendanceRows.length === 0 ? (
          <EmptyState title="Записей на занятия пока нет" />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b border-line bg-surface-subtle/50 text-xs text-ink-muted">
                <tr>
                  <th className="px-5 py-3 text-left font-medium">Абонемент / группа</th>
                  <th className="px-4 py-3 text-left font-medium">Ученик</th>
                  <th className="px-4 py-3 text-left font-medium">Дни и время</th>
                  <th className="px-4 py-3 text-center font-medium">Отметка</th>
                  <th className="px-5 py-3 text-right font-medium">Статус</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {attendanceRows.map((row) => (
                  <tr key={row.booking_id} className="hover:bg-surface-subtle/40">
                    <td className="px-5 py-3">
                      <p className="text-xs font-semibold text-ink">
                        {row.payment_schedule?.subscription_title || row.payment_schedule?.title || row.schedule_title}
                      </p>
                      <p className="text-[11px] text-ink-muted">
                        {row.instructor_name} · {row.room}
                      </p>
                    </td>
                    <td className="px-4 py-3 text-sm font-medium text-ink whitespace-nowrap">
                      {row.student_name}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs tabular-nums text-ink whitespace-nowrap">
                      {formatDate(row.starts_at, { day: "numeric", month: "short" }, row.timezone)}{" "}
                      <span className="text-ink-subtle">{formatTime(row.starts_at, row.timezone)}</span>
                    </td>
                    <td className="px-4 py-3 text-center whitespace-nowrap">
                      {row.booking_status === "confirmed" ? (
                        <div className="inline-flex items-center gap-1">
                          <Button
                            size="sm"
                            variant={row.attendance === "present" ? "primary" : "secondary"}
                            onClick={() =>
                              void onMarkAttendance(row, row.attendance === "present" ? null : "present")
                            }
                          >
                            <Check className="h-3.5 w-3.5" />
                            Был
                          </Button>
                          <Button
                            size="sm"
                            variant={row.attendance === "absent" ? "danger" : "secondary"}
                            onClick={() =>
                              void onMarkAttendance(row, row.attendance === "absent" ? null : "absent")
                            }
                          >
                            Не был
                          </Button>
                        </div>
                      ) : (
                        <span className="text-xs text-ink-subtle">
                          {row.booking_status === "waitlisted" ? "Очередь" : "Отменено"}
                        </span>
                      )}
                    </td>
                    <td className="px-5 py-3 text-right whitespace-nowrap">
                      <PaymentStatusButton
                        schedule={row.payment_schedule}
                        showLabel
                        onClick={() => {
                          if (row.payment_schedule) onOpenPaymentSchedule(row.payment_schedule);
                        }}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      )}
    </section>
  );
}
