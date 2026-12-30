import React, { useMemo, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
} from "lucide-react";
import { formatDate, formatRubles } from "../lib/format";
import type { PaymentInstallment, PaymentSchedule } from "../types";
import { Button, EmptyState, SegmentedTabs } from "./ui";

type PeriodMode = "month" | "week";

interface PaymentEvent {
  id: string;
  dateKey: string; // YYYY-MM-DD
  amountMinor: number;
  status: "paid" | "pending" | "overdue";
  studentName: string;
  title: string;
  note?: string;
  schedule: PaymentSchedule;
}

const WEEKDAYS_SHORT = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];

function toDateKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function parseDateKey(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const s = String(raw).trim();
  const match = s.match(/^(\d{4}-\d{2}-\d{2})/);
  if (match) return match[1];
  const parsed = new Date(s);
  if (Number.isNaN(parsed.getTime())) return null;
  return toDateKey(parsed);
}

function startOfWeekMonday(date: Date): Date {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const day = d.getDay(); // 0=Sun..6=Sat
  const diff = day === 0 ? -6 : 1 - day;
  d.setDate(d.getDate() + diff);
  return d;
}

function startOfMonth(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), 1);
}

function addDays(date: Date, delta: number): Date {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  d.setDate(d.getDate() + delta);
  return d;
}

function daysInMonth(year: number, monthIndex: number): number {
  return new Date(year, monthIndex + 1, 0).getDate();
}

function normalizeInstallmentStatus(
  inst: PaymentInstallment,
  dateKey: string,
  todayKey: string,
): "paid" | "pending" | "overdue" {
  if (inst.status === "paid") return "paid";
  if (inst.status === "overdue") return "overdue";
  if (dateKey < todayKey) return "overdue";
  return "pending";
}

function buildEvents(schedules: PaymentSchedule[], todayKey: string): PaymentEvent[] {
  const events: PaymentEvent[] = [];
  for (const ps of schedules) {
    const insts = Array.isArray(ps.installments) ? ps.installments : [];
    if (insts.length > 0) {
      for (const inst of insts) {
        const dk = parseDateKey(inst.due_date);
        if (!dk) continue;
        events.push({
          id: `${ps.id}:${inst.id}`,
          dateKey: dk,
          amountMinor: Math.max(0, Number(inst.amount_minor || 0)),
          status: normalizeInstallmentStatus(inst, dk, todayKey),
          studentName: ps.student_name || "Ученик",
          title: ps.title,
          note: inst.note || undefined,
          schedule: ps,
        });
      }
    } else {
      const dk = parseDateKey(ps.due_date) || parseDateKey(ps.updated_at);
      if (!dk) continue;
      const isPaid = ps.debt_minor === 0 && ps.net_amount_minor > 0;
      const status: "paid" | "pending" | "overdue" = isPaid
        ? "paid"
        : dk < todayKey
          ? "overdue"
          : "pending";
      events.push({
        id: `${ps.id}:main`,
        dateKey: dk,
        amountMinor: isPaid ? ps.paid_amount_minor : ps.debt_minor || ps.net_amount_minor,
        status,
        studentName: ps.student_name || "Ученик",
        title: ps.title,
        note: ps.notes || undefined,
        schedule: ps,
      });
    }
  }
  return events.sort((a, b) => a.dateKey.localeCompare(b.dateKey) || b.amountMinor - a.amountMinor);
}

function capitalize(str: string): string {
  return str ? str.charAt(0).toUpperCase() + str.slice(1) : str;
}

function formatMonthTitle(date: Date): string {
  return capitalize(
    date.toLocaleDateString("ru-RU", { month: "long", year: "numeric" }),
  );
}

function formatShortRuDate(dateKey: string): string {
  return formatDate(`${dateKey}T12:00:00`, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function formatDayMonth(date: Date): string {
  return date.toLocaleDateString("ru-RU", { day: "numeric", month: "short" });
}

export function PaymentTimeline({
  schedules,
  onSelectSchedule,
  headerAction,
}: {
  schedules: PaymentSchedule[];
  onSelectSchedule: (ps: PaymentSchedule) => void;
  headerAction?: React.ReactNode;
}) {
  const [periodMode, setPeriodMode] = useState<PeriodMode>("month");
  const [anchorDate, setAnchorDate] = useState<Date>(() => new Date());
  const [selectedDateKey, setSelectedDateKey] = useState<string | null>(null);

  const todayKey = useMemo(() => toDateKey(new Date()), []);
  const allEvents = useMemo(() => buildEvents(schedules, todayKey), [schedules, todayKey]);

  const { dayKeys, startKey, endKey, periodLabel } = useMemo(() => {
    if (periodMode === "month") {
      const first = startOfMonth(anchorDate);
      const count = daysInMonth(first.getFullYear(), first.getMonth());
      const keys = Array.from({ length: count }, (_, idx) => toDateKey(addDays(first, idx)));
      return {
        dayKeys: keys,
        startKey: keys[0],
        endKey: keys[keys.length - 1],
        periodLabel: formatMonthTitle(first),
      };
    }
    const monday = startOfWeekMonday(anchorDate);
    const sunday = addDays(monday, 6);
    const keys = Array.from({ length: 7 }, (_, idx) => toDateKey(addDays(monday, idx)));
    return {
      dayKeys: keys,
      startKey: keys[0],
      endKey: keys[6],
      periodLabel: `${formatDayMonth(monday)} — ${formatDayMonth(sunday)} ${sunday.getFullYear()}`,
    };
  }, [periodMode, anchorDate]);

  const periodEvents = useMemo(
    () => allEvents.filter((e) => e.dateKey >= startKey && e.dateKey <= endKey),
    [allEvents, startKey, endKey],
  );

  const eventsByDay = useMemo(() => {
    const map = new Map<string, PaymentEvent[]>();
    for (const ev of periodEvents) {
      const list = map.get(ev.dateKey) || [];
      list.push(ev);
      map.set(ev.dateKey, list);
    }
    return map;
  }, [periodEvents]);

  const totals = useMemo(() => {
    let paid = 0;
    let pending = 0;
    let overdue = 0;
    for (const ev of periodEvents) {
      if (ev.status === "paid") paid += ev.amountMinor;
      else if (ev.status === "overdue") overdue += ev.amountMinor;
      else pending += ev.amountMinor;
    }
    return {
      total: paid + pending + overdue,
      paid,
      pending,
      overdue,
    };
  }, [periodEvents]);

  const maxDayTotal = useMemo(() => {
    let max = 0;
    for (const dk of dayKeys) {
      const sum = (eventsByDay.get(dk) || []).reduce((acc, ev) => acc + ev.amountMinor, 0);
      if (sum > max) max = sum;
    }
    return Math.max(max, 100000);
  }, [dayKeys, eventsByDay]);

  const visibleEvents = useMemo(() => {
    if (!selectedDateKey) return periodEvents;
    return periodEvents.filter((e) => e.dateKey === selectedDateKey);
  }, [periodEvents, selectedDateKey]);

  const shiftPeriod = (dir: -1 | 1) => {
    setSelectedDateKey(null);
    if (periodMode === "month") {
      setAnchorDate((prev) => new Date(prev.getFullYear(), prev.getMonth() + dir, 1));
    } else {
      setAnchorDate((prev) => addDays(prev, dir * 7));
    }
  };

  const goToday = () => {
    setSelectedDateKey(null);
    setAnchorDate(new Date());
  };

  return (
    <section className="rounded-xl border border-line bg-surface overflow-hidden">
      {/* Top Toolbar: Period switcher (Месяц / Неделя) + Date nav + Action */}
      <div className="border-b border-line px-5 py-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <SegmentedTabs
            value={periodMode}
            onChange={(next) => {
              setPeriodMode(next);
              setSelectedDateKey(null);
            }}
            ariaLabel="Период графика платежей"
            options={[
              { value: "month", label: "Месяц" },
              { value: "week", label: "Неделя" },
            ]}
          />
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => shiftPeriod(-1)}
              aria-label="Предыдущий период"
              className="grid h-8 w-8 place-items-center rounded-lg border border-line bg-canvas/60 text-ink-muted hover:text-ink hover:bg-surface-subtle cursor-pointer"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <Button variant="secondary" size="sm" onClick={goToday}>
              Сегодня
            </Button>
            <button
              type="button"
              onClick={() => shiftPeriod(1)}
              aria-label="Следующий период"
              className="grid h-8 w-8 place-items-center rounded-lg border border-line bg-canvas/60 text-ink-muted hover:text-ink hover:bg-surface-subtle cursor-pointer"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
          <h2 className="text-sm font-semibold text-ink whitespace-nowrap">{periodLabel}</h2>
        </div>

        {headerAction}
      </div>

      {/* Period summary strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-line border-b border-line bg-canvas/40">
        <div className="px-5 py-3.5">
          <p className="text-xs text-ink-muted">Всего за период</p>
          <p className="mt-0.5 font-mono text-lg font-semibold tabular-nums text-ink">
            {formatRubles(totals.total)}
          </p>
        </div>
        <div className="px-5 py-3.5">
          <p className="text-xs text-ink-muted">Оплачено</p>
          <p className="mt-0.5 font-mono text-lg font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
            {formatRubles(totals.paid)}
          </p>
        </div>
        <div className="px-5 py-3.5">
          <p className="text-xs text-ink-muted">Ожидается</p>
          <p className="mt-0.5 font-mono text-lg font-semibold tabular-nums text-amber-600 dark:text-amber-400">
            {formatRubles(totals.pending)}
          </p>
        </div>
        <div className="px-5 py-3.5">
          <p className="text-xs text-ink-muted">Просрочено</p>
          <p className="mt-0.5 font-mono text-lg font-semibold tabular-nums text-red-600 dark:text-red-400">
            {formatRubles(totals.overdue)}
          </p>
        </div>
      </div>

      {/* Visual Chart: Month stacked bar timeline OR Week 7-day calendar strip */}
      <div className="px-5 py-5 border-b border-line">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
          <p className="text-xs font-medium text-ink-muted">
            {periodMode === "month"
              ? "График платежей по дням месяца"
              : "График платежей на неделю"}
            {selectedDateKey ? ` · выбрано ${formatShortRuDate(selectedDateKey)}` : ""}
          </p>
          <div className="flex items-center gap-4 text-[11px] text-ink-subtle">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-xs bg-emerald-500" />
              Оплачено
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-xs bg-amber-500" />
              Ожидается
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-xs bg-red-500" />
              Просрочено
            </span>
            {selectedDateKey ? (
              <button
                type="button"
                onClick={() => setSelectedDateKey(null)}
                className="text-accent-ink hover:underline cursor-pointer"
              >
                Сбросить дату
              </button>
            ) : null}
          </div>
        </div>

        {periodMode === "month" ? (
          <div className="overflow-x-auto pb-1">
            <div className="grid gap-1 min-w-[680px]" style={{ gridTemplateColumns: `repeat(${dayKeys.length}, minmax(0, 1fr))` }}>
              {dayKeys.map((dk) => {
                const dayNum = Number(dk.slice(8, 10));
                const list = eventsByDay.get(dk) || [];
                const paid = list.filter((e) => e.status === "paid").reduce((a, b) => a + b.amountMinor, 0);
                const pending = list.filter((e) => e.status === "pending").reduce((a, b) => a + b.amountMinor, 0);
                const overdue = list.filter((e) => e.status === "overdue").reduce((a, b) => a + b.amountMinor, 0);
                const sum = paid + pending + overdue;
                const heightPct = sum > 0 ? Math.max(12, Math.round((sum / maxDayTotal) * 100)) : 0;
                const paidPct = sum > 0 ? (paid / sum) * 100 : 0;
                const pendingPct = sum > 0 ? (pending / sum) * 100 : 0;
                const overduePct = sum > 0 ? (overdue / sum) * 100 : 0;
                const isToday = dk === todayKey;
                const isSelected = dk === selectedDateKey;
                return (
                  <button
                    key={dk}
                    type="button"
                    onClick={() => setSelectedDateKey((prev) => (prev === dk ? null : dk))}
                    title={
                      sum > 0
                        ? `${formatShortRuDate(dk)}: ${formatRubles(sum)} (${list.length} плат.)`
                        : formatShortRuDate(dk)
                    }
                    className={`group flex flex-col items-center gap-1.5 rounded-md px-0.5 py-1.5 cursor-pointer transition-colors ${
                      isSelected
                        ? "bg-accent-soft/80"
                        : isToday
                          ? "bg-surface-subtle/90"
                          : "hover:bg-surface-subtle/60"
                    }`}
                  >
                    <div className="h-32 w-full max-w-[18px] flex flex-col justify-end rounded-xs bg-surface-subtle/50 overflow-hidden">
                      {sum > 0 ? (
                        <div className="w-full flex flex-col justify-end" style={{ height: `${heightPct}%` }}>
                          {overdue > 0 ? (
                            <div className="w-full bg-red-500" style={{ height: `${overduePct}%` }} />
                          ) : null}
                          {pending > 0 ? (
                            <div className="w-full bg-amber-500" style={{ height: `${pendingPct}%` }} />
                          ) : null}
                          {paid > 0 ? (
                            <div className="w-full bg-emerald-500" style={{ height: `${paidPct}%` }} />
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                    <span
                      className={`font-mono text-[11px] tabular-nums leading-none ${
                        isSelected
                          ? "font-semibold text-accent-ink"
                          : isToday
                            ? "font-semibold text-ink underline underline-offset-2"
                            : sum > 0
                              ? "font-medium text-ink"
                              : "text-ink-subtle"
                      }`}
                    >
                      {dayNum}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-7 gap-2.5">
            {dayKeys.map((dk, idx) => {
              const list = eventsByDay.get(dk) || [];
              const sum = list.reduce((acc, ev) => acc + ev.amountMinor, 0);
              const dateObj = new Date(`${dk}T12:00:00`);
              const isToday = dk === todayKey;
              const isSelected = dk === selectedDateKey;
              return (
                <div
                  key={dk}
                  className={`rounded-lg border p-3 flex flex-col gap-2 min-h-[144px] ${
                    isSelected
                      ? "border-accent bg-accent-soft/40"
                      : isToday
                        ? "border-line-strong bg-surface-subtle/50"
                        : "border-line bg-canvas/30"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => setSelectedDateKey((prev) => (prev === dk ? null : dk))}
                    className="flex items-baseline justify-between gap-2 text-left cursor-pointer border-b border-line pb-2"
                  >
                    <span className="text-xs font-semibold text-ink">
                      {WEEKDAYS_SHORT[idx]}, {dateObj.getDate()} {dateObj.toLocaleDateString("ru-RU", { month: "short" })}
                    </span>
                    {sum > 0 ? (
                      <span className="font-mono text-[11px] tabular-nums text-ink-muted">
                        {formatRubles(sum)}
                      </span>
                    ) : null}
                  </button>

                  {list.length === 0 ? (
                    <p className="text-[11px] text-ink-subtle mt-auto">Нет платежей</p>
                  ) : (
                    <div className="space-y-1.5">
                      {list.map((ev) => {
                        const color =
                          ev.status === "paid"
                            ? "text-emerald-600 dark:text-emerald-400"
                            : ev.status === "overdue"
                              ? "text-red-600 dark:text-red-400"
                              : "text-amber-600 dark:text-amber-400";
                        return (
                          <button
                            key={ev.id}
                            type="button"
                            onClick={() => onSelectSchedule(ev.schedule)}
                            className="w-full rounded-md border border-line bg-surface px-2 py-1.5 text-left hover:border-line-strong cursor-pointer transition-colors"
                          >
                            <p className="truncate text-xs font-medium text-ink">{ev.studentName}</p>
                            <p className={`font-mono text-[11px] tabular-nums font-semibold ${color}`}>
                              {formatRubles(ev.amountMinor)}
                            </p>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Chronological table for selected period with explicit Date column */}
      <div>
        {visibleEvents.length === 0 ? (
          <div className="py-8">
            <EmptyState
              title="На выбранный период платежей нет"
              description="Переключите месяц или неделю либо создайте новый график платежей с датой."
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b border-line bg-surface-subtle/50 text-xs text-ink-muted">
                <tr>
                  <th className="px-5 py-3 text-left font-medium">Дата</th>
                  <th className="px-4 py-3 text-left font-medium">Ученик</th>
                  <th className="px-4 py-3 text-left font-medium">Абонемент / этап</th>
                  <th className="px-4 py-3 text-right font-medium">Сумма</th>
                  <th className="px-5 py-3 text-right font-medium">Статус</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {visibleEvents.map((ev) => {
                  const isPaid = ev.status === "paid";
                  const isOverdue = ev.status === "overdue";
                  const StatusIcon = isPaid ? CheckCircle2 : isOverdue ? AlertCircle : Clock;
                  const statusClass = isPaid
                    ? "text-emerald-600 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/40"
                    : isOverdue
                      ? "text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40"
                      : "text-amber-600 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-950/40";
                  const statusLabel = isPaid
                    ? "Оплачен"
                    : isOverdue
                      ? "Просрочен"
                      : "Ожидается";
                  return (
                    <tr key={ev.id} className="hover:bg-surface-subtle/40">
                      <td className="px-5 py-3 font-mono text-xs tabular-nums text-ink whitespace-nowrap">
                        {formatShortRuDate(ev.dateKey)}
                      </td>
                      <td className="px-4 py-3 font-medium text-ink whitespace-nowrap">
                        {ev.studentName}
                      </td>
                      <td className="px-4 py-3 text-ink-muted">
                        <p className="text-ink text-xs font-medium">{ev.title}</p>
                        {ev.note ? (
                          <p className="text-[11px] text-ink-subtle truncate max-w-[280px]">{ev.note}</p>
                        ) : null}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-xs tabular-nums font-semibold text-ink whitespace-nowrap">
                        {formatRubles(ev.amountMinor)}
                      </td>
                      <td className="px-5 py-3 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => onSelectSchedule(ev.schedule)}
                          className={`inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium cursor-pointer transition-colors ${statusClass}`}
                        >
                          <StatusIcon className="h-3.5 w-3.5 shrink-0" />
                          <span>{statusLabel}</span>
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}
