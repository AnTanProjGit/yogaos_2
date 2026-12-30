import type { ClassBlockCheck, Role, TokenPair } from "../types";

type BrowserSession = { access_token: string; demo_roles: Role[]; demo_role: Role | null };
type SessionTokens = TokenPair & { browser?: Omit<BrowserSession, "access_token"> };

const BASE = "/api/v1";
const SESSION_KEY = "yogaos.session";

const ERROR_MESSAGES: Record<string, string> = {
  "Invalid email or password": "Неверный email или пароль.",
  "Email is already registered": "Аккаунт с таким email уже существует.",
  "Organization slug is already used": "Этот короткий адрес уже занят. Выберите другой.",
  "File is too large": "Размер файла превышает 32 МБ.",
  "Unsupported file format": "Этот формат файла не поддерживается.",
  "File is empty": "Выберите непустой файл.",
  "Studio settings changed": "Настройки изменились в другой вкладке. Обновите страницу.",
  "Health profile changed": "Профиль здоровья обновлён. Перезагрузите данные.",
  "Health access is restricted": "Доступ преподавателей к ограничениям выключен в настройках студии.",
  "Exercise is unavailable in this studio": "Одно из упражнений отсутствует в атласе студии.",
  "FAISS is unavailable": "FAISS недоступен в текущем окружении.",
  "Class plan changed": "Версия плана изменилась. Обновите данные перед сохранением.",
  "Class plan is empty": "Добавьте хотя бы один блок в план.",
  "No atlas exercises for this level": "В атласе нет упражнений для выбранного уровня.",
  "Exercise already exists": "Упражнение с таким идентификатором уже существует.",
  "Copy the template into a class plan first": "Сначала создайте рабочий план из шаблона.",
  "Studio timezone changed": "Часовой пояс студии изменился. Обновите страницу.",
  "Local time is ambiguous or does not exist": "Выбранное время неоднозначно из-за перевода часов.",
  "Schedule must be in the future and at most twelve hours": "Укажите время в будущем и длительность не более 12 часов.",
  "Choose a saved class plan with blocks": "Выберите сохранённый план (не шаблон) с блоками.",
  "Schedule is shorter than its class plan": "Длительность слота меньше суммы блоков плана.",
  "Instructor is unavailable in this studio": "Этот преподаватель недоступен в студии.",
  "Instructor or room already booked": "Зал или преподаватель уже заняты в это время.",
  "Schedule is closed for booking changes": "Изменять записи можно только до начала занятия.",
  "Student practice restrictions block booking": "Ограничения или статус профиля здоровья блокируют запись.",
  "Student already booked at this time": "Ученик уже записан на другое занятие в это время.",
  "Schedule is full": "Свободных мест нет, лист ожидания выключен.",
  "Schedule capacity is below confirmed bookings": "Вместимость не может быть меньше числа подтверждённых записей.",
  "Attendance is only available after the start for confirmed bookings":
    "Посещаемость отмечается после начала занятия для подтверждённых записей.",
  "Invitation is unavailable": "Проверьте код, срок действия и email вашего аккаунта.",
  "Account already belongs to this studio": "Этот аккаунт уже состоит в выбранной студии.",
  "Student account cannot be linked": "Невозможно привязать аккаунт к этой карточке.",
  "Invitation email differs from student card": "Email приглашения отличается от указанного в карточке.",
  "Student is anonymized": "Карточка ученика обезличена.",
  "Active student profile is required": "Требуется активная карточка ученика, связанная с аккаунтом.",
  "No upcoming group": "На ближайшие 7 дней нет запланированной группы.",
  "No checked adaptation for this booking": "Для этого ученика пока нет готовой проверенной замены.",
  "Booking is not confirmed": "Действие доступно только для подтверждённой записи.",
  "Payment is already verified": "Оплата уже подтверждена администратором.",
  "MAX bot is not configured": "Внешний бот MAX не подключён в текущем окружении.",
  "Google sign-in is unavailable": "Вход через Google недоступен. Войдите по электронной почте.",
  "Ollama model is unavailable": "Указанная модель недоступна на сервере Ollama.",
  "Gemini API key is not configured": "Для Gemini задайте GEMINI_API_KEY на сервере.",
  "Gemini model is unavailable": "Проверьте название модели Gemini.",
  "Member not found": "Участник студии не найден.",
  "Member role cannot be changed": "Эту роль нельзя изменить с вашими правами.",
  "Member password cannot be changed": "Для смены пароля нужны права во всех студиях участника.",
  "Member profile cannot be changed": "Для изменения имени нужны права во всех студиях участника.",
  "Member access cannot be revoked": "Доступ этого участника защищён.",
  "Account is inactive": "Учётная запись неактивна.",
  "Demo role is unavailable": "Эта демо-роль сейчас недоступна.",
  "Password recovery is not configured": "Почта для восстановления пока не настроена. Попросите администратора создать ссылку для входа с новым паролем.",
  "Password recovery link is unavailable": "Ссылка истекла или уже использована. Запросите новую ссылку.",
};

export class ApiError extends Error {
  status: number;
  checks?: ClassBlockCheck[];

  constructor(status: number, detail?: string, checks?: ClassBlockCheck[]) {
    const fallback =
      status === 0
        ? "Нет связи с сервером. Проверьте подключение."
        : status === 401
          ? "Сессия истекла. Войдите снова."
          : status === 403
            ? "У вашей роли недостаточно прав для этого действия."
            : status === 404
              ? "Запись не найдена."
              : status === 409
                ? "Конфликт данных. Проверьте введённые значения."
                : status === 422
                  ? "Проверьте корректность полей."
                  : "Не удалось выполнить запрос.";
    super((detail && ERROR_MESSAGES[detail]) || fallback);
    this.status = status;
    this.checks = checks;
  }
}

let tokens: SessionTokens | null = null;
try {
  tokens = JSON.parse(sessionStorage.getItem(SESSION_KEY) || "null");
} catch {
  tokens = null;
}

let refreshPromise: Promise<void> | null = null;
let onExpiredHandler: (() => void) | null = null;
let activeTeacherScope: string | null = null;

export function setOnExpired(handler: () => void) {
  onExpiredHandler = handler;
}

export function setTeacherScope(teacherId: string | null) {
  activeTeacherScope = teacherId;
}

export function getTeacherScope(): string | null {
  return activeTeacherScope;
}

function saveTokens(next: SessionTokens | null) {
  tokens = next;
  if (next) sessionStorage.setItem(SESSION_KEY, JSON.stringify(next));
  else sessionStorage.removeItem(SESSION_KEY);
}

export function isSignedIn(): boolean {
  return Boolean(tokens?.access_token);
}

export function clearTokens() {
  refreshPromise = null;
  saveTokens(null);
}

async function rawFetch(
  path: string,
  options: {
    method?: string;
    body?: unknown;
    token?: string;
    signal?: AbortSignal;
    output?: "json" | "blob";
  } = {},
) {
  const isFormData = options.body instanceof FormData;
  let response: Response;
  try {
    response = await fetch(BASE + path, {
      method: options.method || "GET",
      signal: options.signal,
      cache: "no-store",
      headers: {
        ...(options.body !== undefined && !isFormData ? { "Content-Type": "application/json" } : {}),
        ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
        ...(activeTeacherScope ? { "X-Teacher-Scope": activeTeacherScope } : {}),
      },
      body:
        options.body === undefined || isFormData
          ? (options.body as BodyInit | undefined)
          : JSON.stringify(options.body),
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    throw new ApiError(0);
  }

  if (response.status === 204) return null;

  if (response.ok && options.output === "blob") {
    return response.blob();
  }

  let data: Record<string, unknown> = {};
  try {
    data = (await response.json()) as Record<string, unknown>;
  } catch {
    if (!response.ok) throw new ApiError(response.status);
  }

  if (!response.ok) {
    const detail = typeof data.detail === "string" ? data.detail : undefined;
    const checks = Array.isArray(data.checks) ? (data.checks as ClassBlockCheck[]) : undefined;
    throw new ApiError(response.status, detail, checks);
  }
  return data;
}

function browserTokens({ access_token, ...browser }: BrowserSession): SessionTokens {
  return { access_token, browser, refresh_token: "", token_type: "bearer" };
}

export function getDemoSession() {
  return tokens?.browser;
}

export async function rememberCurrentSession() {
  const session = await apiRequest<BrowserSession>("/auth/session/remember", { method: "POST" });
  saveTokens(browserTokens(session));
}

export async function restoreBrowserSession() {
  const session = (await rawFetch("/auth/session")) as BrowserSession | null;
  if (session) saveTokens(browserTokens(session));
}

async function requestDemoRole(role: Role) {
  return (await rawFetch("/auth/demo-role", { method: "PUT", body: { role } })) as BrowserSession;
}

export async function switchDemoRole(role: Role) {
  saveTokens(browserTokens(await requestDemoRole(role)));
}

async function refreshSession(): Promise<void> {
  const session = tokens;
  if (!session) {
    clearTokens();
    onExpiredHandler?.();
    throw new ApiError(401);
  }
  if (!refreshPromise) {
    const renewal = session.browser
      ? (session.browser.demo_role && session.browser.demo_role !== "admin"
        ? requestDemoRole(session.browser.demo_role)
        : rawFetch("/auth/session") as Promise<BrowserSession | null>)
        .then((result) => {
          if (!result) throw new ApiError(401);
          return browserTokens(result);
        })
      : (rawFetch("/auth/refresh", {
        method: "POST",
        body: { refresh_token: session.refresh_token },
      }) as unknown as Promise<TokenPair>);
    const pending = renewal
      .then((pair) => {
        if (tokens === session) saveTokens(pair);
      })
      .catch((err) => {
        if (tokens === session && err instanceof ApiError && (err.status === 401 || err.status === 403)) {
          clearTokens();
          onExpiredHandler?.();
        }
        throw err;
      })
      .finally(() => {
        if (refreshPromise === pending) refreshPromise = null;
      });
    refreshPromise = pending;
  }
  await refreshPromise;
}

export async function authenticate(
  mode: "login" | "register",
  body: Record<string, string | boolean>,
): Promise<void> {
  const pair = (await rawFetch(`/auth/${mode}`, { method: "POST", body })) as unknown as TokenPair;
  saveTokens(pair);
  if (body.remember_me) await restoreBrowserSession();
}

export async function authenticateWithFirebase(idToken: string, remember: boolean): Promise<void> {
  const pair = (await rawFetch(`/auth/firebase?remember_me=${remember}`, {
    method: "POST",
    token: idToken,
  })) as unknown as TokenPair;
  saveTokens(pair);
  if (remember) await restoreBrowserSession();
}

export async function logoutApi() {
  await rawFetch("/auth/logout", { method: "POST" });
  clearTokens();
}

export async function apiRequest<T>(
  path: string,
  options: {
    method?: string;
    body?: unknown;
    query?: Record<string, string | number | boolean | null | undefined>;
    orgId?: string;
    signal?: AbortSignal;
    output?: "json" | "blob";
  } = {},
): Promise<T> {
  const params = new URLSearchParams();
  if (options.orgId) params.set("organization_id", options.orgId);
  if (options.query) {
    for (const [key, val] of Object.entries(options.query)) {
      if (val !== undefined && val !== null && val !== "") {
        params.set(key, String(val));
      }
    }
  }
  const url = params.size ? `${path}?${params.toString()}` : path;
  try {
    return (await rawFetch(url, { ...options, token: tokens?.access_token })) as T;
  } catch (err) {
    if (err instanceof ApiError && err.status === 401 && (tokens?.refresh_token || tokens?.browser)) {
      await refreshSession();
      return (await rawFetch(url, { ...options, token: tokens?.access_token })) as T;
    }
    throw err;
  }
}

export async function apiList<T>(path: string, orgId: string, signal?: AbortSignal): Promise<T[]> {
  const rows: T[] = [];
  const limit = 100;
  for (let offset = 0; ; offset += limit) {
    const page = await apiRequest<T[]>(path, { orgId, signal, query: { limit, offset } });
    rows.push(...page);
    if (page.length < limit) return rows;
  }
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
