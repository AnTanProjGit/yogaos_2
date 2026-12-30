import { useEffect, useMemo, useState } from "react";
import { apiList, apiRequest } from "../lib/api";
import { formatRubles, KIND_LABELS, ROLE_LABELS } from "../lib/format";
import type {
  AtlasPage, AttendanceRow, ClassPlanSummary, CrmLead, Exercise, KnowledgeSource, PaymentSchedule,
  ScheduleSummary, Student, StudioMember, SubscriptionPlan,
} from "../types";
import { dateKey } from "./CrmCalendars";
import { Button, EmptyState, ErrorBanner, Field, Input, Select, SkeletonRows } from "./ui";

type Value = string | number | null | undefined;
type Kind = "text" | "number" | "money" | "date";
type Filter = { field: string; operator: "contains" | "eq" | "gte" | "lte"; value: string };
type Query = { source: string; columns: string[]; filters: Filter[]; sort: string; descending: boolean };
type Preset = { name: string; query: Query };

interface Column<T> { id: string; name: string; value: (row: T) => Value; kind?: Kind }
interface ReportRow { id: string; cells: Record<string, Value>; edit?: () => void }

function table<T>(
  id: string, title: string, columns: Column<T>[], records: T[],
  getId: (row: T) => string, edit?: (row: T) => void,
) {
  return {
    id, title,
    columns: columns.map(({ id, name, kind = "text" }) => ({ id, name, kind })),
    rows: records.map((row): ReportRow => ({
      id: getId(row),
      cells: Object.fromEntries(columns.map((field) => [field.id, field.value(row)])),
      edit: edit ? () => edit(row) : undefined,
    })),
  };
}

const YES_NO = (active: boolean) => active ? "Активен" : "Архив";
const ATTENDANCE = { present: "Был", absent: "Не был" };
const BOOKINGS = { confirmed: "Подтверждена", waitlisted: "Лист ожидания", cancelled: "Отменена" };
const PAYMENT = { paid: "Оплачено", partial: "Частично", unpaid: "К оплате", reported: "На проверке" };
const LEADS = { new: "Новая", trial: "Пробное", active: "Активная", paused: "Пауза" };

interface ReportsProps {
  orgId: string;
  timezone: string;
  students: Student[];
  payments: PaymentSchedule[];
  attendance: AttendanceRow[];
  subscriptions: SubscriptionPlan[];
  leads: CrmLead[];
  members: StudioMember[];
  sources: KnowledgeSource[];
  editStudent: (record: Student) => void;
  editPayment: (record: PaymentSchedule) => void;
  editSubscription: (record: SubscriptionPlan) => void;
  editLead: (record: CrmLead) => void;
}

async function listPlans(orgId: string, signal: AbortSignal) {
  const rows: ClassPlanSummary[] = [];
  for (let offset = 0; ; offset += 50) {
    const page = await apiRequest<{ items: ClassPlanSummary[]; has_more: boolean }>("/classes", {
      orgId, signal, query: { limit: 50, offset },
    });
    rows.push(...page.items);
    if (!page.has_more) return rows;
  }
}

function allTables(props: ReportsProps, calendar: ScheduleSummary[], plans: ClassPlanSummary[], atlas: Exercise[]) {
  const { students, payments, attendance, subscriptions, leads, members, sources } = props;
  return [
    table("students", "Ученики", [
      { id: "name", name: "Ученик", value: r => r.full_name },
      { id: "status", name: "Статус", value: r => r.anonymized_at ? "Обезличен" : YES_NO(r.is_active) },
      { id: "email", name: "Email", value: r => r.email },
      { id: "phone", name: "Телефон", value: r => r.phone },
      { id: "notes", name: "Заметки", value: r => r.notes },
      { id: "created", name: "Добавлен", kind: "date", value: r => r.created_at },
    ], students, r => r.id, props.editStudent),
    table("payments", "Графики платежей", [
      { id: "student", name: "Ученик", value: r => r.student_name },
      { id: "title", name: "График", value: r => r.title },
      { id: "due", name: "Срок оплаты", kind: "date", value: r => r.due_date },
      { id: "status", name: "Статус", value: r => PAYMENT[r.payment_status] },
      { id: "teacher", name: "Преподаватель", value: r => r.instructor_name },
      { id: "subscription", name: "Абонемент", value: r => r.subscription_title },
      { id: "net", name: "К оплате", kind: "money", value: r => r.net_amount_minor },
      { id: "discount", name: "Скидка", kind: "money", value: r => r.discount_minor },
      { id: "paid", name: "Оплачено", kind: "money", value: r => r.paid_amount_minor },
      { id: "debt", name: "Долг", kind: "money", value: r => r.debt_minor },
      { id: "notes", name: "Заметки", value: r => r.notes },
    ], payments, r => r.id, props.editPayment),
    table("installments", "Взносы по графикам", [
      { id: "student", name: "Ученик", value: r => r.payment.student_name },
      { id: "title", name: "График", value: r => r.payment.title },
      { id: "due", name: "Дата взноса", kind: "date", value: r => r.installment.due_date },
      { id: "amount", name: "Сумма", kind: "money", value: r => r.installment.amount_minor },
      { id: "status", name: "Статус", value: r => ({ paid: "Оплачен", pending: "Ожидается", overdue: "Просрочен" })[r.installment.status] },
      { id: "note", name: "Заметка", value: r => r.installment.note },
    ], payments.flatMap(payment => payment.installments.map(installment => ({ payment, installment }))),
    r => `${r.payment.id}:${r.installment.id}`, r => props.editPayment(r.payment)),
    table("attendance", "Записи и посещения", [
      { id: "student", name: "Ученик", value: r => r.student_name },
      { id: "start", name: "Дата занятия", kind: "date", value: r => r.starts_at },
      { id: "title", name: "Занятие", value: r => r.schedule_title },
      { id: "attendance", name: "Посещение", value: r => r.attendance ? ATTENDANCE[r.attendance] : "Без отметки" },
      { id: "booking", name: "Запись", value: r => BOOKINGS[r.booking_status] },
      { id: "teacher", name: "Преподаватель", value: r => r.instructor_name },
      { id: "room", name: "Зал", value: r => r.room },
      { id: "requested", name: "Дата записи", kind: "date", value: r => r.requested_at },
      { id: "debt", name: "Долг", kind: "money", value: r => r.payment_schedule?.debt_minor },
    ], attendance, r => r.booking_id),
    table("subscriptions", "Абонементы", [
      { id: "title", name: "Абонемент", value: r => r.title },
      { id: "teacher", name: "Преподаватель", value: r => r.instructor_name },
      { id: "price", name: "Цена", kind: "money", value: r => r.price_minor },
      { id: "sessions", name: "Число занятий", kind: "number", value: r => r.sessions_count },
      { id: "duration", name: "Срок (дней)", kind: "number", value: r => r.duration_days },
      { id: "status", name: "Статус", value: r => YES_NO(r.is_active) },
      { id: "room", name: "Зал", value: r => r.room },
      { id: "description", name: "Описание", value: r => r.description },
    ], subscriptions, r => r.id, props.editSubscription),
    table("leads", "Заявки", [
      { id: "name", name: "Имя", value: r => r.full_name },
      { id: "stage", name: "Этап", value: r => LEADS[r.stage] },
      { id: "contact", name: "Контакт", value: r => r.contact },
      { id: "teacher", name: "Преподаватель", value: r => r.instructor_name },
      { id: "subscription", name: "Абонемент", value: r => r.subscription_title },
      { id: "next", name: "Следующий контакт", kind: "date", value: r => r.next_contact_date },
      { id: "notes", name: "Заметки", value: r => r.notes },
    ], leads, r => r.id, props.editLead),
    table("schedules", "Расписание", [
      { id: "title", name: "Занятие", value: r => r.title },
      { id: "date", name: "Дата", kind: "date", value: r => r.starts_at },
      { id: "teacher", name: "Преподаватель", value: r => r.instructor_name },
      { id: "room", name: "Зал", value: r => r.room },
      { id: "confirmed", name: "Записано", kind: "number", value: r => r.confirmed },
      { id: "capacity", name: "Вместимость", kind: "number", value: r => r.capacity },
      { id: "waitlist", name: "Лист ожидания", kind: "number", value: r => r.waitlisted },
      { id: "status", name: "Статус", value: r => r.cancelled_at ? "Отменено" : "В расписании" },
    ], calendar, r => r.id),
    table("plans", "Планы занятий", [
      { id: "title", name: "План", value: r => r.title },
      { id: "objective", name: "Описание", value: r => r.objective },
      { id: "type", name: "Тип", value: r => r.is_template ? "Шаблон" : "План" },
      { id: "minutes", name: "Длительность (мин)", kind: "number", value: r => r.target_minutes },
      { id: "blocks", name: "Блоки", kind: "number", value: r => r.block_count },
      { id: "changed", name: "Обновлён", kind: "date", value: r => r.updated_at },
    ], plans, r => r.id),
    table("members", "Участники студии", [
      { id: "name", name: "Имя", value: r => r.user.full_name },
      { id: "role", name: "Роль", value: r => ROLE_LABELS[r.role] },
      { id: "email", name: "Email", value: r => r.user.email },
      { id: "status", name: "Статус", value: r => YES_NO(r.user.is_active) },
    ], members, r => r.id),
    table("sources", "Библиотека", [
      { id: "title", name: "Материал", value: r => r.title },
      { id: "type", name: "Тип", value: r => r.source_type },
      { id: "status", name: "Статус", value: r => r.status === "indexed" ? "Проиндексирован" : r.status },
      { id: "visible", name: "Доступ", value: r => r.student_visible ? "Для учеников" : "Внутренний" },
      { id: "created", name: "Добавлен", kind: "date", value: r => r.created_at },
    ], sources, r => r.id),
    table("atlas", "Атлас", [
      { id: "title", name: "Упражнение", value: r => r.title },
      { id: "kind", name: "Тип", value: r => KIND_LABELS[r.kind] },
      { id: "group", name: "Группа", value: r => r.group },
      { id: "tags", name: "Метки", value: r => r.tags.join(", ") },
      { id: "equipment", name: "Реквизит", value: r => r.props.join(", ") },
    ], atlas, r => r.id),
  ];
}

const EMPTY_QUERY: Query = { source: "students", columns: [], filters: [], sort: "", descending: false };

function normalize(value: Value, kind: Kind, timezone: string): string | number {
  if (kind === "date") return dateKey(typeof value === "string" ? value : null, timezone) || "";
  if (kind === "money" || kind === "number") return typeof value === "number" ? value : "";
  return String(value ?? "").toLocaleLowerCase("ru");
}

function matches(value: string | number, filter: Filter, kind: Kind) {
  const input = filter.value.trim();
  if (!input) return true;
  if (filter.operator === "contains") return String(value).includes(input.toLocaleLowerCase("ru"));
  if (value === "") return false;
  const target = kind === "number" || kind === "money" ? Number(input.replace(",", ".")) * (kind === "money" ? 100 : 1)
    : input.toLocaleLowerCase("ru");
  if (filter.operator === "gte") return value >= target;
  if (filter.operator === "lte") return value <= target;
  return value === target;
}

function display(value: Value, kind: Kind, timezone: string) {
  if (value === null || value === undefined || value === "") return "—";
  if (kind === "date") return dateKey(String(value), timezone) || "—";
  if (kind === "money") return formatRubles(Number(value));
  return value;
}

function readPresets(key: string): Preset[] {
  try {
    const data: unknown = JSON.parse(localStorage.getItem(key) || "[]");
    return Array.isArray(data) ? data.filter(row => typeof row?.name === "string" &&
      typeof row.query?.source === "string" && Array.isArray(row.query.columns) && Array.isArray(row.query.filters)) : [];
  } catch {
    return [];
  }
}

export function CrmReports(props: ReportsProps) {
  const { orgId, timezone } = props;
  const key = `yogaos.crm-reports.${orgId}`;
  const [presets, setPresets] = useState(() => readPresets(key));
  const [name, setName] = useState("");
  const [query, setQuery] = useState<Query>(EMPTY_QUERY);
  const [calendar, setCalendar] = useState<ScheduleSummary[]>([]);
  const [plans, setPlans] = useState<ClassPlanSummary[]>([]);
  const [atlas, setAtlas] = useState<Exercise[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [saveError, setSaveError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    const signal = controller.signal;
    Promise.all([
      apiList<ScheduleSummary>("/crm/schedules", orgId, signal),
      listPlans(orgId, signal),
      apiRequest<AtlasPage>("/asanas", { orgId, signal, query: { limit: 200 } }),
    ]).then(([scheduleRows, planRows, atlasRows]) => {
      if (signal.aborted) return;
      setCalendar(scheduleRows);
      setPlans(planRows);
      setAtlas(atlasRows.items);
    }).catch((err) => {
      if (!signal.aborted) setLoadError(err instanceof Error ? err.message : "Не удалось загрузить справочники.");
    }).finally(() => { if (!signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [orgId]);

  const tables = useMemo(() => allTables(props, calendar, plans, atlas), [props, calendar, plans, atlas]);
  const source = tables.find((entry) => entry.id === query.source) || tables[0];
  const columns = source.columns.filter(field => query.columns.length === 0 || query.columns.includes(field.id));
  const rows = source.rows.filter(row => query.filters.every(filter => {
    const column = source.columns.find(field => field.id === filter.field);
    return !column || matches(normalize(row.cells[filter.field], column.kind, timezone), filter, column.kind);
  }));
  const sort = source.columns.find(field => field.id === query.sort);
  if (sort) rows.sort((a, b) => {
    const left = normalize(a.cells[sort.id], sort.kind, timezone);
    const right = normalize(b.cells[sort.id], sort.kind, timezone);
    const direction = query.descending ? -1 : 1;
    return direction * (typeof left === "number" && typeof right === "number"
      ? left - right : String(left).localeCompare(String(right), "ru", { numeric: true }));
  });
  const externalSource = ["schedules", "plans", "atlas"].includes(source.id);

  function save() {
    const title = name.trim();
    if (!title) return;
    const updated = [...presets.filter(item => item.name !== title), { name: title, query }];
    try {
      localStorage.setItem(key, JSON.stringify(updated));
      setPresets(updated);
      setSaveError("");
    } catch {
      setSaveError("Браузер не смог сохранить выборку.");
    }
  }

  return (
    <section className="space-y-4 rounded-xl border border-line bg-surface p-4 sm:p-5">
      <h2 className="text-sm font-semibold text-ink">Выборки CRM</h2>
      <div className="grid gap-3 md:grid-cols-3">
        <Field label="Таблица">
          <Select value={source.id} onChange={(e) => setQuery({ ...EMPTY_QUERY, source: e.target.value })}>
            {tables.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
          </Select>
        </Field>
        <Field label="Сортировка">
          <Select value={query.sort} onChange={(e) => setQuery({ ...query, sort: e.target.value })}>
            <option value="">По умолчанию</option>
            {source.columns.map(field => <option value={field.id} key={field.id}>{field.name}</option>)}
          </Select>
        </Field>
        <Field label="Порядок">
          <Select value={query.descending ? "desc" : "asc"} onChange={(e) => setQuery({ ...query, descending: e.target.value === "desc" })}>
            <option value="asc">По возрастанию</option>
            <option value="desc">По убыванию</option>
          </Select>
        </Field>
      </div>
      <fieldset className="flex flex-wrap gap-3 text-xs text-ink-muted">
        <legend className="mb-2 font-semibold">Столбцы</legend>
        {source.columns.map(field => {
          const selected = columns.map(column => column.id);
          const checked = selected.includes(field.id);
          return <label className="flex items-center gap-1.5" key={field.id}>
            <input type="checkbox" checked={checked} disabled={checked && selected.length === 1}
              onChange={() => setQuery({ ...query, columns: checked ? selected.filter(id => id !== field.id) : [...selected, field.id] })} />
            {field.name}
          </label>;
        })}
      </fieldset>
      <div className="space-y-2 border-t border-line pt-3">
        {query.filters.map((filter, index) => {
          const field = source.columns.find(item => item.id === filter.field);
          const change = (next: Filter) => setQuery({ ...query, filters: query.filters.map((item, i) => i === index ? next : item) });
          return (
            <div key={index} className="grid gap-2 sm:grid-cols-[1fr_auto_1fr_auto]">
              <Select value={filter.field} aria-label="Поле фильтра" onChange={(e) => change({ field: e.target.value, operator: "eq", value: "" })}>
                {source.columns.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
              </Select>
              <Select value={filter.operator} aria-label="Условие фильтра" onChange={(e) => change({ ...filter, operator: e.target.value as Filter["operator"] })}>
                <option value="eq">Равно</option>
                {field?.kind === "text" ? <option value="contains">Содержит</option> : <>
                  <option value="gte">Не меньше</option><option value="lte">Не больше</option>
                </>}
              </Select>
              <Input aria-label="Значение фильтра" value={filter.value} placeholder={field?.kind === "money" ? "Сумма в ₽" : "Значение"}
                type={field?.kind === "date" ? "date" : field?.kind === "money" || field?.kind === "number" ? "number" : "text"}
                step={field?.kind === "money" ? "0.01" : undefined} onChange={(e) => change({ ...filter, value: e.target.value })} />
              <Button onClick={() => setQuery({ ...query, filters: query.filters.filter((_, i) => i !== index) })}>Удалить</Button>
            </div>
          );
        })}
        <Button size="sm" onClick={() => setQuery({ ...query, filters: [...query.filters, {
          field: source.columns[0].id, operator: source.columns[0].kind === "text" ? "contains" : "eq", value: "",
        }] })}>Добавить фильтр</Button>
      </div>
      <div className="flex flex-wrap items-end gap-2 border-t border-line pt-3">
        <label className="grid gap-1 text-xs text-ink-muted">
          Название выборки
          <Input value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <Button disabled={!name.trim()} onClick={save}>Сохранить выборку</Button>
        {presets.length ? <label className="grid gap-1 text-xs text-ink-muted">
          Сохранённые выборки
          <Select value="" onChange={(e) => {
            const preset = presets.find(item => item.name === e.target.value);
            if (preset) { setName(preset.name); setQuery(preset.query); }
          }}>
            <option value="">Выберите</option>
            {presets.map(item => <option key={item.name} value={item.name}>{item.name}</option>)}
          </Select>
        </label> : null}
      </div>
      {saveError ? <ErrorBanner message={saveError} /> : null}
      {externalSource && loadError ? <ErrorBanner message={loadError} /> : externalSource && loading ? <SkeletonRows count={4} /> : rows.length ? (
        <div className="max-h-[36rem] overflow-auto rounded-lg border border-line">
          <table aria-label="Результаты выборки" className="w-full text-left text-xs">
            <thead className="sticky top-0 bg-surface-subtle text-ink-muted">
              <tr>
                {columns.map(field => <th scope="col" key={field.id} className="min-w-24 px-3 py-2">{field.name}</th>)}
                {rows.some(row => row.edit) ? <th scope="col" className="px-3 py-2">Действие</th> : null}
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {rows.map(row => (
                <tr key={row.id}>
                  {columns.map(field => <td key={field.id} className="max-w-72 break-words px-3 py-2">{display(row.cells[field.id], field.kind, timezone)}</td>)}
                  {row.edit ? <td className="px-3 py-2"><Button size="sm" onClick={row.edit}>Изменить</Button></td> : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <EmptyState title="Нет записей по заданным условиям" />}
      <p className="text-xs tabular-nums text-ink-muted" aria-live="polite">Записей {rows.length}</p>
    </section>
  );
}
