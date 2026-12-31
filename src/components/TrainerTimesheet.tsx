import { useEffect, useState } from "react";
import { apiRequest } from "../lib/api";
import { durationMinutes, formatDateTime, formatRubles } from "../lib/format";
import type { FinanceTransaction, SchedulePage, ScheduleSummary, StudioMember } from "../types";
import { Button, EmptyState, ErrorBanner, Field, Input, Select, SkeletonRows } from "./ui";

export function TrainerTimesheet({ orgId, instructors, timezone, onOpenFinance }: {
  orgId: string; instructors: StudioMember[]; timezone: string; onOpenFinance: () => void;
}) {
  const [month, setMonth] = useState(() => new Date().toLocaleDateString("sv-SE", { timeZone: timezone }).slice(0, 7));
  const [trainer, setTrainer] = useState("");
  const [lessons, setLessons] = useState<ScheduleSummary[]>([]);
  const [operations, setOperations] = useState<FinanceTransaction[]>([]);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    const [year, selectedMonth] = month.split("-").map(Number);
    const days = new Date(Date.UTC(year, selectedMonth, 0)).getUTCDate();
    async function readSchedule() {
      const result: ScheduleSummary[] = [];
      const limit = 50;
      for (let offset = 0; ; offset += limit) {
        const page = await apiRequest<SchedulePage>("/schedules", {
          orgId, query: { start: month + "-01", days, limit, offset }, signal: controller.signal,
        });
        result.push(...page.items);
        if (!page.has_more) return result;
      }
    }
    setLoading(true);
    setError("");
    setDrafts({});
    void Promise.all([
      readSchedule(), apiRequest<FinanceTransaction[]>("/finance/transactions", { orgId, signal: controller.signal }),
    ]).then(([schedule, funds]) => {
      if (controller.signal.aborted) return;
      setLessons(schedule);
      setOperations(funds.filter((row) => row.occurred_on.startsWith(month) && row.kind === "expense"));
    }).catch((err: Error) => {
      if (!controller.signal.aborted) {
        setLessons([]);
        setOperations([]);
        setError(err.message);
      }
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [month, orgId]);

  async function save(lesson: ScheduleSummary) {
    const value = drafts[lesson.id];
    const minutes = value === "" ? null : Number(value);
    if (minutes !== null && (!Number.isInteger(minutes) || minutes < 0 || minutes > 720)) {
      setError("Укажите целое число минут от 0 до 720 или очистите поле.");
      return;
    }
    setError("");
    setSaving(lesson.id);
    try {
      await apiRequest("/schedules/" + lesson.id + "/timesheet", {
        orgId, method: "PUT", body: { worked_minutes: minutes },
      });
      setLessons((previous) => previous.map((entry) => entry.id === lesson.id ? { ...entry, worked_minutes: minutes } : entry));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(null);
    }
  }

  const visible = lessons.filter((lesson) => !trainer || lesson.instructor_id === trainer);
  const names = new Map(instructors.map(({ user }) => [user.id, user.full_name]));
  for (const lesson of lessons) {
    if (lesson.instructor_id && !names.has(lesson.instructor_id)) names.set(lesson.instructor_id, lesson.instructor_name);
  }
  for (const operation of operations) {
    if (operation.instructor_id && operation.instructor_name && !names.has(operation.instructor_id)) {
      names.set(operation.instructor_id, operation.instructor_name);
    }
  }

  return (
    <section className="space-y-4 rounded-xl border border-line bg-surface p-4 sm:p-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h2 className="text-lg font-semibold">График работы и табель тренеров</h2>
        <Button onClick={onOpenFinance}>Перейти к выплатам</Button>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Месяц"><Input type="month" value={month} disabled={Boolean(saving)} onChange={(e) => e.target.value && setMonth(e.target.value)} /></Field>
        <Field label="Тренер"><Select value={trainer} onChange={(e) => setTrainer(e.target.value)}>
          <option value="">Все тренеры</option>
          {[...names].map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </Select></Field>
      </div>
      {error ? <ErrorBanner message={error} /> : null}
      <p className="text-sm text-ink-muted">График берётся из расписания. После окончания занятия внесите фактические минуты; пустое поле означает, что работа ещё не подтверждена.</p>
      {loading ? <SkeletonRows count={4} /> : <>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead><tr>{["Тренер", "Занятий по графику", "План, мин", "Факт, мин", "Выплачено", "Запланировано"].map((item) =>
              <th scope="col" className="whitespace-nowrap p-2" key={item}>{item}</th>)}</tr></thead>
            <tbody>{[...names].filter(([id]) => !trainer || id === trainer).map(([id, name]) => {
              const entries = lessons.filter((entry) => entry.instructor_id === id && !entry.cancelled_at);
              const payments = operations.filter((row) => row.instructor_id === id);
              const total = (status: "paid" | "planned") => payments.filter((row) => row.status === status).reduce((sum, row) => sum + row.amount_minor, 0);
              return <tr className="border-t border-line tabular-nums" key={id}>
                <td className="p-2">{name}</td><td className="p-2">{entries.length}</td>
                <td className="p-2">{entries.reduce((sum, entry) => sum + durationMinutes(entry.starts_at, entry.ends_at), 0)}</td>
                <td className="p-2">{entries.reduce((sum, entry) => sum + (entry.worked_minutes ?? 0), 0)}</td>
                <td className="whitespace-nowrap p-2">{formatRubles(total("paid"))}</td>
                <td className="whitespace-nowrap p-2">{formatRubles(total("planned"))}</td>
              </tr>;
            })}</tbody>
          </table>
        </div>
        {visible.length ? <div className="overflow-x-auto"><table className="w-full text-left text-sm">
          <thead><tr>{["Начало", "Тренер", "Занятие и зал", "План, мин", "Факт, мин"].map((item) =>
            <th scope="col" className="whitespace-nowrap p-2" key={item}>{item}</th>)}</tr></thead>
          <tbody>{visible.map((row) => <tr key={row.id} className="border-t border-line">
            <td className="whitespace-nowrap p-2">{formatDateTime(row.starts_at, timezone)}</td>
            <td className="p-2">{row.instructor_name}</td><td className="p-2">{row.title} · {row.room}</td>
            <td className="p-2">{durationMinutes(row.starts_at, row.ends_at)}</td>
            <td className="p-2">
              {row.cancelled_at ? "Отменено" : !row.instructor_id ? "Тренер не назначен" : Date.parse(row.ends_at) > Date.now() ? "По графику" :
                <div className="flex gap-2">
                  <Input className="w-24" type="number" min={0} max={720} step={1} aria-label={"Фактические минуты: " + row.title}
                    value={drafts[row.id] ?? row.worked_minutes ?? ""} disabled={Boolean(saving)}
                    onChange={(e) => setDrafts({ ...drafts, [row.id]: e.target.value })} />
                  <Button size="sm" loading={saving === row.id}
                    disabled={Boolean(saving) || drafts[row.id] === undefined || drafts[row.id] === String(row.worked_minutes ?? "")}
                    onClick={() => void save(row)}>Сохранить</Button>
                </div>}
            </td>
          </tr>)}</tbody>
        </table></div> : <EmptyState title="В этом месяце занятий нет" />}
      </>}
    </section>
  );
}
