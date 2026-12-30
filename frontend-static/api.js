const base = "/api/v1";
const reasons = {
  "Invalid email or password": "Проверьте email и пароль.",
  "Email is already registered": "Аккаунт с таким email уже существует.",
  "Organization slug is already used": "Этот адрес занят. Укажите другой.",
  "File is too large": "Размер файла превышает 32 МБ.",
  "Unsupported file format": "Этот формат файла не поддерживается.",
  "File content does not match its format": "Содержимое файла не соответствует его расширению.",
  "File is empty": "Выберите непустой файл.",
  "Could not read the voice recording": "Не удалось прочитать запись. Попробуйте записать вопрос снова.",
  "Speech not recognized": "Речь не распознана. Попробуйте сказать вопрос ещё раз.",
  "Unsupported voice format": "Формат записи этого браузера не поддерживается.",
  "Voice recording is too large": "Запись получилась слишком большой. Попробуйте сказать вопрос короче.",
  "Voice recording exceeds 20 seconds": "Вопрос должен занимать не больше 20 секунд.",
  "Voice recognition unavailable": "Распознавание речи сейчас недоступно. Вопрос можно ввести вручную.",
  "Studio settings changed": "Настройки уже изменились. Обновите страницу перед сохранением.",
  "Health profile changed": "Профиль уже изменился. Обновите страницу перед сохранением.",
  "Health access is restricted": "Доступ к ограничениям учеников выключен в настройках студии.",
  "Exercise is unavailable in this studio": "Одного из упражнений больше нет в каталоге студии. Обновите страницу.",
  "Ollama model is unavailable": "Эта модель Ollama сейчас недоступна. Обновите список или выберите другую.",
  "FAISS is unavailable": "FAISS ещё не установлен на сервере.",
  "Class plan changed": "Версия плана изменилась. Обновите страницу перед сохранением или назначением.",
  "Class plan is empty": "Добавьте хотя бы один блок.",
  "Enable Ollama in studio settings": "Включите Ollama и выберите модель в настройках студии.",
  "No atlas exercises for this level": "В атласе нет упражнений для выбранного уровня.",
  "Studio generation limit reached": "Достигнут месячный лимит генерации студии.",
  "Model returned an invalid class draft": "Модель не вернула корректный план. Повторите запрос или выберите другую модель.",
  "Ollama generation is unavailable": "Ollama сейчас недоступна. Повторите запрос позже.",
  "Atlas is full": "В атласе уже 200 упражнений.",
  "Exercise already exists": "Упражнение уже создано. Откройте атлас.",
  "Copy the template into a class plan first": "Создайте план из шаблона перед назначением.",
  "Class catalog changed since assignment": "Атлас изменился с момента назначения. Сохраните новую версию плана и повторите проверку.",
  "Studio timezone changed": "Часовой пояс студии изменился. Обновите страницу.",
  "Local time is ambiguous or does not exist": "Это местное время неоднозначно или отсутствует из-за перевода часов. Выберите другое время.",
  "Schedule must be in the future and at most twelve hours": "Укажите время в будущем и длительность до 12 часов.",
  "Choose a saved class plan with blocks": "Выберите план с сохранёнными блоками.",
  "Schedule is shorter than its class plan": "Занятие короче выбранного плана. Измените время окончания.",
  "Instructor is unavailable in this studio": "Этот преподаватель недоступен в студии.",
  "Instructor or room already booked": "Зал или преподаватель заняты в это время.",
  "Schedule is closed for booking changes": "Записи можно менять до начала занятия.",
  "Student practice restrictions block booking": "Ограничения или статус профиля ученика блокируют запись. Проверьте раздел «Здоровье и практика».",
  "Student already booked at this time": "Ученик уже записан на другое занятие в это время.",
  "Schedule is full": "Свободных мест нет. Лист ожидания выключен.",
  "Attendance is only available after the start for confirmed bookings": "Посещение отмечается после начала занятия по подтверждённой записи.",
  "Invitation is unavailable": "Проверьте код, срок действия и email аккаунта.",
  "Account already belongs to this studio": "Этот аккаунт уже состоит в студии.",
  "Student account cannot be linked": "Для этой карточки нельзя создать связь с аккаунтом.",
  "Invitation email differs from student card": "Укажите электронную почту из карточки ученика.",
  "Student is anonymized": "Карточка обезличена.",
  "Active student profile is required": "Нужна активная карточка ученика, связанная с аккаунтом.",
  "Model could not verify yoga sources": "Модель не смогла выбрать фрагменты источников. Попробуйте переформулировать вопрос.",
  "Source changed before publishing": "Материал изменился. Обновите страницу и проверьте фрагменты перед публикацией.",
  "MAX bot is not configured": "Администратор сервера ещё не подключил MAX.",
  "Booking is not confirmed": "Оплата и участие доступны по подтверждённой записи.",
  "Payment is already verified": "Администратор уже подтвердил оплату.",
  "Payment reporting period has ended": "Срок учёта оплаты в кабинете истёк. Обратитесь в студию.",
  "No upcoming group": "На ближайшую неделю нет вашей группы.",
  "No checked adaptation for this booking": "Сейчас для этого ученика нет проверенного варианта. Проверьте ограничения и план.",
};

export class ApiError extends Error {
  constructor(status, detail) {
    super(reasons[detail] || {
      0: "Нет связи с сервером. Проверьте подключение.",
      401: "Сессия истекла. Войдите снова.",
      403: "У вашей роли нет доступа к этому действию.",
      404: "Запись не найдена или больше недоступна.",
      409: "Возник конфликт данных. Проверьте введённые значения.",
      422: "Проверьте выделенные поля.",
      429: "Слишком много запросов. Повторите позже.",
    }[status] || "Сервер не смог выполнить запрос. Повторите позже.");
    this.status = status;
    this.fields = Array.isArray(detail) ? detail : [];
  }

  get uncertain() {
    return this.status === 0 || this.status >= 500;
  }
}

async function send(path, { method = "GET", body, signal, token, keepalive, output } = {}) {
  const multipart = body instanceof FormData;
  let response;
  try {
    response = await fetch(base + path, {
      method, signal, keepalive, cache: "no-store",
      headers: {
        ...(body !== undefined && !multipart ? { "Content-Type": "application/json" } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body === undefined || multipart ? body : JSON.stringify(body),
    });
  } catch (error) {
    if (error.name === "AbortError") throw error;
    throw new ApiError(0);
  }

  if (response.status === 204) return null;
  let data;
  try {
    data = response.ok && output === "blob" ? await response.blob() : await response.json();
  } catch (error) {
    if (error.name === "AbortError") throw error;
    throw new ApiError(response.ok ? 502 : response.status);
  }
  if (!response.ok) {
    const error = new ApiError(response.status, data.detail);
    if (data.detail === "Class assignment blocked" && Array.isArray(data.checks)) error.checks = data.checks;
    throw error;
  }
  return data;
}

export function createApi(onExpired) {
  const key = "yogaos.session";
  let tokens;
  let lifetime = new AbortController();
  let refreshing;

  try {
    tokens = JSON.parse(sessionStorage.getItem(key) || "null");
  } catch {
    tokens = null;
  }
  const legacyToken = localStorage.getItem("yogaos_token");
  if (!tokens && legacyToken) tokens = { access_token: legacyToken };
  localStorage.removeItem("yogaos_token");
  localStorage.removeItem("yogaos_organization");

  function storeTokens(pair) {
    tokens = pair;
    if (pair) sessionStorage.setItem(key, JSON.stringify(pair));
    else sessionStorage.removeItem(key);
  }

  function clear() {
    lifetime.abort();
    lifetime = new AbortController();
    refreshing = undefined;
    storeTokens(null);
  }

  function expire() {
    clear();
    onExpired();
  }

  async function renew(sessionSignal) {
    if (!tokens?.refresh_token) {
      expire();
      throw new ApiError(401);
    }
    if (!refreshing) {
      const current = send("/auth/refresh", {
        method: "POST", body: { refresh_token: tokens.refresh_token }, signal: sessionSignal,
      }).then((pair) => {
        sessionSignal.throwIfAborted();
        storeTokens(pair);
      }).catch((error) => {
        if (error.status === 401 && !sessionSignal.aborted) expire();
        throw error;
      }).finally(() => {
        if (refreshing === current) refreshing = undefined;
      });
      refreshing = current;
    }
    await refreshing;
  }

  return {
    get signedIn() { return Boolean(tokens?.access_token); },
    async authenticate(mode, body, signal) {
      const pair = await send(`/auth/${mode}`, { method: "POST", body, signal });
      signal.throwIfAborted();
      clear();
      storeTokens(pair);
    },
    async request(path, options = {}) {
      const sessionSignal = lifetime.signal;
      const signal = options.signal ? AbortSignal.any([options.signal, sessionSignal]) : sessionSignal;
      const token = tokens?.access_token;
      try {
        return await send(path, { ...options, signal, token });
      } catch (error) {
        if (error.status !== 401) throw error;
        signal.throwIfAborted();
        if (token === tokens?.access_token) await renew(sessionSignal);
        signal.throwIfAborted();
        try {
          return await send(path, { ...options, signal, token: tokens?.access_token });
        } catch (retryError) {
          if (retryError.status === 401 && !signal.aborted) expire();
          throw retryError;
        }
      }
    },
    logout() {
      const token = tokens?.access_token;
      clear();
      if (token) void send("/auth/logout", { method: "POST", token, keepalive: true }).catch(() => {});
    },
  };
}
