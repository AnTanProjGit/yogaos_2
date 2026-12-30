export const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
})[char]);

const paths = {
  mic: '<rect x="9" y="3" width="6" height="12" rx="3"/><path d="M5 11a7 7 0 0 0 14 0m-7 7v3m-3 0h6"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="2"/>',
  home: '<path d="m3 10 9-7 9 7v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M9 21v-7h6v7"/>',
  users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2m20 0v-2a4 4 0 0 0-3-4m-3-12a4 4 0 0 1 0 8"/><circle cx="9" cy="7" r="4"/>',
  book: '<path d="M12 7c-3-3-6-3-10-2v14c4-1 7-1 10 2 3-3 6-3 10-2V5c-4-1-7-1-10 2v14"/>',
  spark: '<path d="M10 3c1 5 3 7 8 8-5 1-7 3-8 8-1-5-3-7-8-8 5-1 7-3 8-8Zm9 11v7m-3.5-3.5h7"/>',
  studio: '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M9 21v-5h6v5M9 8h.01M15 8h.01M9 12h.01M15 12h.01"/>',
  settings: '<path d="M4 6h16M4 12h16M4 18h16"/><circle cx="8" cy="6" r="2" fill="var(--sidebar-bg, #f8f6ee)"/><circle cx="16" cy="12" r="2" fill="var(--sidebar-bg, #f8f6ee)"/><circle cx="10" cy="18" r="2" fill="var(--sidebar-bg, #f8f6ee)"/>',
  arrow: '<path d="M4 12h15m-6-6 6 6-6 6"/>',
  left: '<path d="M20 12H5m6-6-6 6 6 6"/>',
  diagonal: '<path d="M6 18 18 6M8 6h10v10"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  date: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 11h18"/>',
  chevron: '<path d="m9 6 6 6-6 6"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  logout: '<path d="M10 17v4H4V3h6v4m4 10 5-5-5-5M9 12h10"/>',
  search: '<circle cx="10.5" cy="10.5" r="6"/><path d="m15 15 5 5"/>',
  file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zm0 0v6h6M8 13h8m-8 4h6"/>',
  edit: '<path d="m15 5 4 4M4 20l5-1L21 7a2.8 2.8 0 0 0-4-4L5 15z"/>',
  archive: '<rect x="3" y="4" width="18" height="5" rx="1"/><path d="M5 9v11h14V9m-9 4h4"/>',
  rotate: '<path d="M4 11a8 8 0 1 1 1 7m-1-7V4m0 7h7"/>',
};

export function icon(name, size = 20) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name] || ""}</svg>`;
}

export const brand = `<span class="brand"><img src="/ui/mark.svg" width="40" height="40" alt=""><b>YogaOS</b></span>`;
export const ornament = `<div class="ornament" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i><i></i></div>`;

export function initials(name) {
  return esc(name.trim().split(/\s+/).slice(0, 2).map((part) => [...part][0]).join("").toLocaleUpperCase("ru"));
}

export function date(value, options = { day: "numeric", month: "long", year: "numeric" }) {
  return new Intl.DateTimeFormat("ru-RU", options).format(new Date(value));
}

export function heading(title, description = "", action = "") {
  return `<header class="page-heading"><div><h1>${esc(title)}</h1>
    ${description ? `<p>${esc(description)}</p>` : ""}</div>${action}</header>`;
}

export function backLink(path, text) {
  return `<a class="back-link" href="#${path}">${icon("left", 17)}${text}</a>`;
}

export function stateCard(title, detail = "", action = "", symbol = "file") {
  return `<div class="state-card"><span class="tile-icon">${icon(symbol)}</span><h3>${esc(title)}</h3>
    ${detail ? `<p>${esc(detail)}</p>` : ""}${action}</div>`;
}

export const loading = `<div class="loading" role="status"><span class="spinner"></span>Загружаем данные…</div>`;

export function loadError(error, back = "") {
  const title = { 403: "Доступ ограничен", 404: "Запись недоступна" }[error.status] || "Не удалось загрузить данные";
  const retry = ![403, 404].includes(error.status);
  return stateCard(title, error.message, `<div class="button-row">${retry ?
    '<button type="button" class="button secondary" data-retry>Повторить</button>' : ""}${back}</div>`);
}

export function field(name, label, { value = "", type = "text", attrs = "", options } = {}) {
  const binding = `id="field-${name}" name="${name}" aria-describedby="error-${name}" ${attrs}`;
  let control;
  if (type === "textarea") control = `<textarea ${binding}>${esc(value)}</textarea>`;
  else if (options) control = `<select ${binding}>${options.map(([key, text]) =>
    `<option value="${esc(key)}" ${key === value ? "selected" : ""}>${esc(text)}</option>`).join("")}</select>`;
  else control = `<input type="${type}" ${binding} value="${esc(value)}">`;
  return `<div class="field"><label for="field-${name}">${label}</label>${control}
    <span id="error-${name}" data-field-error="${name}" class="field-error" hidden></span></div>`;
}

export const formMessages = '<p class="form-message" role="alert" hidden></p>';

const validation = {
  string_too_short: ({ min_length }) => `Введите не менее ${min_length} символов.`,
  string_too_long: ({ max_length }) => `Введите не более ${max_length} символов.`,
  string_pattern_mismatch: () => "Проверьте формат значения.",
  greater_than_equal: ({ ge }) => `Минимальное значение — ${ge}.`,
  less_than_equal: ({ le }) => `Максимальное значение — ${le}.`,
  missing: () => "Заполните поле.",
};

export function fieldProblem(name, message) {
  const error = new Error("Проверьте выделенные поля.");
  error.fields = [{ loc: [name], message }];
  return error;
}

export function bindForm(form, submit, { signal, onError, verify } = {}) {
  const message = form.querySelector(".form-message");
  const button = form.querySelector('[type="submit"]');
  const label = button.textContent;
  let busy = false;

  function report(error) {
    message.textContent = error.message;
    message.hidden = false;
    let first;
    for (const issue of error.fields || []) {
      const name = issue.loc.at(-1);
      const note = [...form.querySelectorAll("[data-field-error]")].find((item) => item.dataset.fieldError === name);
      const input = form.elements.namedItem(name);
      if (!note || !input) continue;
      note.textContent = issue.message || (name === "email" ? "Введите корректный email." :
        validation[issue.type]?.(issue.ctx || {}) || "Проверьте значение.");
      note.hidden = false;
      input.setAttribute("aria-invalid", "true");
      first ||= input;
    }
    first?.focus();
  }

  function pending(value) {
    busy = value;
    button.disabled = value;
    button.textContent = value ? "Подождите…" : label;
    form.setAttribute("aria-busy", String(value));
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (busy) return;
    const values = Object.fromEntries(new FormData(form));
    form.querySelectorAll("[aria-invalid]").forEach((input) => input.removeAttribute("aria-invalid"));
    form.querySelectorAll("[data-field-error]").forEach((note) => { note.hidden = true; });
    message.hidden = true;
    pending(true);
    let waitingForCheck = false;
    try {
      await submit(values, event.submitter);
    } catch (error) {
      if (signal?.aborted || error.name === "AbortError") return;
      const mapped = onError?.(error, values) || error;
      report(mapped);
      if (verify && error.uncertain) {
        waitingForCheck = true;
        message.textContent = "Связь прервалась во время сохранения. Проверьте запись на сервере перед повтором.";
        const check = document.createElement("button");
        check.type = "button";
        check.className = "button secondary";
        check.textContent = "Проверить сохранение";
        button.after(check);
        check.focus();
        check.onclick = async () => {
          check.disabled = true;
          try {
            const found = await verify(values);
            if (signal?.aborted) return;
            check.remove();
            if (!found) {
              message.textContent = "Запись с этими изменениями пока не найдена. Проверьте ввод и повторите сохранение.";
              pending(false);
              button.focus();
            }
          } catch (verificationError) {
            if (signal?.aborted) return;
            report(verificationError);
            check.disabled = false;
          }
        };
      }
    } finally {
      if (!signal?.aborted) {
        pending(false);
        button.disabled = waitingForCheck;
      }
    }
  });
}
