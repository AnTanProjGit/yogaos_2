import { useCallback, useEffect, useState, type FormEvent } from "react";
import { apiRequest } from "../lib/api";
import { formatRubles } from "../lib/format";
import type { FinanceTransaction, StudioMember } from "../types";
import { Button, EmptyState, ErrorBanner, Field, Input, Select, SkeletonRows } from "./ui";

const CATEGORIES = {
  income: ["Прочие поступления", "Продажа товаров", "Аренда зала"],
  expense: ["Выплата тренеру", "Аренда", "Налоги и взносы", "Коммунальные услуги", "Реклама", "Оборудование", "Банковские комиссии", "Прочие расходы"],
};
const STATUS = { planned: "Запланировано", paid: "Проведено", cancelled: "Отменено" };
type Kind = FinanceTransaction["kind"];

export function FinancePanel({ orgId, instructors, onOpenCrm }: {
  orgId: string; instructors: StudioMember[]; onOpenCrm: () => void;
}) {
  const today = new Date().toLocaleDateString("sv-SE");
  const [month, setMonth] = useState(today.slice(0, 7));
  const [rows, setRows] = useState<FinanceTransaction[]>([]);
  const [filter, setFilter] = useState<Kind | "all" | "payroll">("all");
  const [kind, setKind] = useState<Kind>("expense");
  const [category, setCategory] = useState("Аренда");
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(today);
  const [description, setDescription] = useState("");
  const [trainer, setTrainer] = useState("");
  const [status, setStatus] = useState<"planned" | "paid">("planned");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setError("");
    setLoading(true);
    try {
      setRows(await apiRequest<FinanceTransaction[]>("/finance/transactions", { orgId }));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [orgId]);

  useEffect(() => { void load(); }, [load]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await apiRequest("/finance/transactions", {
        orgId, method: "POST",
        body: {
          kind, category, amount_minor: Math.round(Number(amount) * 100), status,
          occurred_on: date + "T12:00:00Z", description,
          instructor_id: category === "Выплата тренеру" ? trainer : null,
        },
      });
      setMonth(date.slice(0, 7));
      setFilter("all");
      setAmount("");
      setDescription("");
      await load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function changeStatus(row: FinanceTransaction, next: FinanceTransaction["status"]) {
    setError("");
    setBusy(true);
    try {
      await apiRequest("/finance/transactions/" + row.id + "/status", {
        orgId, method: "PATCH", body: { status: next },
      });
      await load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const period = rows.filter((row) => row.occurred_on.startsWith(month));
  const sum = (kind: Kind, status: FinanceTransaction["status"]) =>
    period.filter((row) => row.kind === kind && row.status === status).reduce((total, row) => total + row.amount_minor, 0);
  const income = sum("income", "paid");
  const expenses = sum("expense", "paid");
  const visible = period.filter((row) => filter === "all" || row.kind === filter ||
    (filter === "payroll" && row.kind === "expense" && Boolean(row.instructor_id)));
  const expenseCategories = new Map<string, number>();
  for (const row of period) {
    if (row.kind === "expense" && row.status === "paid") {
      expenseCategories.set(row.category, (expenseCategories.get(row.category) ?? 0) + row.amount_minor);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <Field label="Месяц"><Input type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} /></Field>
        <Button onClick={onOpenCrm}>Оплаты учеников и долги · CRM</Button>
      </div>
      {error ? <ErrorBanner message={error} /> : null}
      <p className="text-sm text-ink-muted">Отчёт по журналу студии. История оплат учеников ведётся отдельно в CRM и не суммируется с этим журналом автоматически.</p>
      {loading ? <SkeletonRows count={3} /> : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          {([
            ["Поступило", income], ["Израсходовано", expenses], ["Денежный результат", income - expenses],
            ["Ожидается поступлений", sum("income", "planned")], ["Предстоит выплатить", sum("expense", "planned")],
          ] as const).map(([label, total]) => (
            <section key={label} className="rounded-xl border border-line bg-surface p-4">
              <p className="text-xs text-ink-muted">{label}</p>
              <p className="mt-1 text-xl font-semibold tabular-nums">{formatRubles(total)}</p>
            </section>
          ))}
        </div>
      )}
      <section className="rounded-xl border border-line bg-surface p-4 sm:p-5">
        <h2 className="font-semibold">Добавить поступление или расход</h2>
        <form className="mt-4 grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-3" onSubmit={submit}>
          <Field label="Тип"><Select value={kind} onChange={(e) => {
            const next = e.target.value as Kind;
            setKind(next);
            setCategory(CATEGORIES[next][0]);
          }}><option value="expense">Расход</option><option value="income">Поступление</option></Select></Field>
          <Field label="Категория"><Select value={category} onChange={(e) => setCategory(e.target.value)}>
            {CATEGORIES[kind].map((item) => <option key={item}>{item}</option>)}
          </Select></Field>
          <Field label="Сумма, ₽"><Input type="number" step="0.01" min="0.01" max="10000000" required value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
          <Field label="Дата операции"><Input type="date" required value={date} onChange={(e) => setDate(e.target.value)} /></Field>
          <Field label="Статус"><Select value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
            <option value="planned">Запланировано</option><option value="paid">Проведено</option>
          </Select></Field>
          {category === "Выплата тренеру" ? <Field label="Тренер"><Select required value={trainer} onChange={(e) => setTrainer(e.target.value)}>
            <option value="">Выберите тренера</option>
            {instructors.map(({ user }) => <option key={user.id} value={user.id}>{user.full_name}</option>)}
          </Select></Field> : null}
          <Field label="Назначение"><Input value={description} maxLength={2000} onChange={(e) => setDescription(e.target.value)} /></Field>
          <Button type="submit" variant="primary" loading={busy}>Сохранить операцию</Button>
        </form>
      </section>
      {expenseCategories.size ? <section className="rounded-xl border border-line bg-surface p-4">
        <h2 className="font-semibold">Оплаченные расходы по категориям</h2>
        <dl className="mt-3 grid gap-2 sm:grid-cols-2">
          {[...expenseCategories].map(([label, total]) => <div key={label} className="flex justify-between gap-3 border-b border-line py-1 text-sm">
            <dt>{label}</dt><dd className="tabular-nums">{formatRubles(total)}</dd>
          </div>)}
        </dl>
      </section> : null}
      <section className="space-y-3 rounded-xl border border-line bg-surface p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-semibold">Журнал операций</h2>
          <Select aria-label="Тип операций в журнале" value={filter} onChange={(e) => setFilter(e.target.value as typeof filter)}>
            <option value="all">Все операции</option><option value="income">Поступления</option>
            <option value="expense">Расходы</option><option value="payroll">Выплаты тренерам</option>
          </Select>
        </div>
        {visible.length ? <div className="overflow-x-auto"><table className="w-full text-left text-sm">
          <thead className="text-ink-muted"><tr>{["Дата", "Категория", "Назначение", "Сумма", "Статус"].map((item) =>
            <th key={item} scope="col" className="whitespace-nowrap px-2 py-2">{item}</th>)}</tr></thead>
          <tbody>{visible.map((row) => <tr key={row.id} className="border-t border-line">
            <td className="whitespace-nowrap p-2">{row.occurred_on.slice(0, 10)}</td><td className="p-2">{row.category}</td>
            <td className="p-2">{[row.instructor_name, row.description].filter(Boolean).join(" · ") || "—"}</td>
            <td className="whitespace-nowrap p-2 tabular-nums">{row.kind === "expense" ? "−" : "+"}{formatRubles(row.amount_minor)}</td>
            <td className="p-2"><Select aria-label={"Статус: " + row.category} disabled={busy} value={row.status}
              onChange={(e) => void changeStatus(row, e.target.value as FinanceTransaction["status"])}>
              {Object.entries(STATUS).map(([value, name]) => <option value={value} key={value}>{name}</option>)}
            </Select></td>
          </tr>)}</tbody>
        </table></div> : !loading && <EmptyState title="Нет операций за выбранный период" />}
      </section>
    </div>
  );
}
