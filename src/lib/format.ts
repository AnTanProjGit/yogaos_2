import type { ExerciseKind, ExerciseLevel, Intensity, ReviewLevel, Role } from "../types";

export const ROLE_LABELS: Record<Role, string> = {
  owner: "Владелец",
  admin: "Администратор",
  teacher: "Преподаватель",
  student: "Ученик",
};

export const INTENSITY_LABELS: Record<Intensity, string> = {
  low: "Низкая",
  moderate: "Средняя",
  high: "Высокая",
};

export const KIND_LABELS: Record<ExerciseKind, string> = {
  asana: "Асана",
  breathing: "Дыхание",
  meditation: "Медитация",
  relaxation: "Релаксация",
};

export const LEVEL_LABELS: Record<ExerciseLevel, string> = {
  beginner: "Начальный",
  intermediate: "Средний",
  advanced: "Продвинутый",
};

export const REVIEW_LABELS: Record<ReviewLevel, string> = {
  pending: "Ждёт проверки",
  standard: "Без ограничений",
  adapted: "Адаптировано",
  hold: "Приостановлено",
};

export const AUDIT_LABELS: Record<string, string> = {
  read: "Просмотр профиля",
  update: "Обновление сведений",
  withdraw: "Отзыв согласия",
  check: "Проверка упражнений",
  class_check: "Проверка плана занятия",
  schedule_check: "Проверка при записи",
  group_check: "Проверка группы",
  anonymize: "Обезличивание карточки",
};

export function isAdminRole(role?: Role | null): boolean {
  return role === "owner" || role === "admin";
}

export function isStaffRole(role?: Role | null): boolean {
  return role === "owner" || role === "admin" || role === "teacher";
}

export function isInstructorRole(role?: Role | null): boolean {
  return role === "owner" || role === "teacher";
}

export function formatInitials(name: string): string {
  const parts = String(name || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (!parts.length) return "YO";
  return parts
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || "")
    .join("");
}

export function formatDate(value: string | Date, opts?: Intl.DateTimeFormatOptions, timeZone?: string): string {
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return new Intl.DateTimeFormat("ru-RU", {
    day: "numeric",
    month: "short",
    ...opts,
    ...(timeZone ? { timeZone } : {}),
  }).format(d);
}

export function formatTime(value: string | Date, timeZone?: string): string {
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return new Intl.DateTimeFormat("ru-RU", {
    hour: "2-digit",
    minute: "2-digit",
    ...(timeZone ? { timeZone } : {}),
  }).format(d);
}

export function formatDateTime(value: string | Date, timeZone?: string): string {
  return `${formatDate(value, { day: "numeric", month: "short" }, timeZone)}, ${formatTime(value, timeZone)}`;
}

export function formatRubles(amountMinor: number): string {
  const rubles = amountMinor / 100;
  return new Intl.NumberFormat("ru-RU", {
    style: "currency",
    currency: "RUB",
    maximumFractionDigits: rubles % 1 === 0 ? 0 : 2,
  }).format(rubles);
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} Б`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} КБ`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} МБ`;
}

export function todayIsoDate(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function addDaysIso(dateStr: string, delta: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + delta));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
}

export function localDateInputValue(offsetHours = 24): string {
  const d = new Date(Date.now() + offsetHours * 3600_000);
  d.setMinutes(0, 0, 0);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  const h = String(d.getHours()).padStart(2, "0");
  return `${y}-${m}-${day}T${h}:00`;
}

export function durationMinutes(startIso: string, endIso: string): number {
  const diff = Date.parse(endIso) - Date.parse(startIso);
  return Math.max(0, Math.round(diff / 60_000));
}
