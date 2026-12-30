import { backLink, bindForm, date, esc, field, fieldProblem, formMessages, loading, loadError, stateCard } from "../ui.js";

const reviewLevels = {
  pending: "Ожидает проверки",
  standard: "Проверен",
  adapted: "При утверждённых ограничениях",
  hold: "Практика приостановлена",
};
const intensities = { low: "Низкая", moderate: "Средняя", high: "Высокая" };
const actions = { read: "Просмотр", save: "Сохранение", check: "Проверка упражнений", withdraw: "Отзыв согласия",
  class_check: "Проверка плана занятия", assign_class: "Назначение занятия",
  schedule_check: "Проверка записи на занятие", anonymize: "Обезличивание карточки",
  group_review: "Проверка состава группы", group_adapt: "Сохранение адаптации" };
const split = (value, delimiter) => value.split(delimiter).map((part) => part.trim()).filter(Boolean);

function bindProfile(form, profile, path, ctx, onSaved) {
  const fileInput = form.querySelector("[data-health-file]");
  const fileStatus = form.querySelector("[data-file-status]");
  const conditions = form.elements.conditions;
  const review = form.elements.review_level;
  conditions.oninput = () => { review.value = "pending"; };
  fileInput.onchange = async () => {
    const file = fileInput.files[0];
    if (!file) return;
    try {
      if (file.size > 32768) throw new Error("Выберите файл размером до 32 КБ.");
      const text = await file.text();
      if (ctx.signal.aborted) return;
      const values = file.name.toLowerCase().endsWith(".json") ?
        JSON.parse(text).conditions : split(text, /\r?\n/);
      if (!Array.isArray(values) || !values.length || values.length > 40 ||
          values.some((value) => typeof value !== "string" || !value.trim() || value.trim().length > 160 || /[\r\n]/.test(value))) {
        throw new Error("Укажите до 40 сведений, каждое длиной до 160 символов.");
      }
      conditions.value = values.map((value) => value.trim()).join("\n");
      review.value = "pending";
      fileStatus.textContent = "Сведения загружены в форму. Проверьте текст перед сохранением.";
    } catch (error) {
      if (!ctx.signal.aborted) fileStatus.textContent = error instanceof SyntaxError ?
        "Проверьте формат JSON. Ожидается объект с массивом conditions." : error.message;
    } finally {
      if (!ctx.signal.aborted) fileInput.value = "";
    }
  };
  bindForm(form, async (values) => {
    const conditions = split(values.conditions, /\r?\n/);
    const blocked_tags = split(values.blocked_tags, ",");
    if (conditions.length > 40 || conditions.some((entry) => entry.length > 160)) {
      throw fieldProblem("conditions", "Введите до 40 сведений, каждое длиной до 160 символов.");
    }
    if (blocked_tags.length > 30 || blocked_tags.some((entry) => entry.length > 60)) {
      throw fieldProblem("blocked_tags", "Введите до 30 меток длиной до 60 символов.");
    }
    await ctx.request(path, { method: "PUT", body: {
      version: profile?.version || null, consent: Boolean(values.consent), conditions, blocked_tags,
      review_level: values.review_level, max_intensity: values.max_intensity,
    } });
    if (!ctx.signal.aborted) onSaved();
  }, { signal: ctx.signal });
}

function bindExerciseCheck(form, exercises, path, ctx) {
  const result = form.querySelector("[data-check-result]");
  const titles = new Map(exercises.map(({ id, title }) => [id, title]));
  bindForm(form, async () => {
    const exercise_ids = new FormData(form).getAll("exercise");
    if (!exercise_ids.length || exercise_ids.length > 50) throw new Error("Выберите от 1 до 50 упражнений.");
    result.innerHTML = loading;
    try {
      const checks = await ctx.request(`${path}/check`, { method: "POST", body: { exercise_ids } });
      if (ctx.signal.aborted) return;
      result.innerHTML = `<ul class="practice-results">${checks.map((check) => {
        const blocked = check.status === "blocked";
        return `<li><strong>${esc(titles.get(check.id))}</strong>
          <span class="pill ${blocked ? "warning" : "neutral"}">${blocked ? "Заблокировано" : "Конфликтов не найдено"}</span>
          ${check.reasons.map((item) => `<p>${esc(item)}</p>`).join("")}
          ${check.alternatives.length ? `<p>Варианты в той же группе</p>
            <ul>${check.alternatives.map(({ title }) => `<li>${esc(title)}</li>`).join("")}</ul>` : ""}</li>`;
      }).join("")}</ul><p class="notice">При травмах и заболеваниях согласуйте план со специалистом.</p>`;
    } catch (error) {
      if (!ctx.signal.aborted) result.textContent = "";
      throw error;
    }
  }, { signal: ctx.signal });
}

export async function showHealth(target, student, ctx, feedback = "") {
  const back = backLink(ctx.link(`/students/${student.id}`), "К карточке ученика");
  target.innerHTML = `<div class="detail-body stack">${back}<h2>Здоровье и практика</h2><p>${esc(student.full_name)}</p>
    ${feedback ? `<p class="notice" role="status" tabindex="-1">${esc(feedback)}</p>` : ""}
    <div id="health-content">${loading}</div></div>`;
  const panel = target.querySelector("#health-content");
  const path = `/students/${student.id}/health`;
  try {
    const { can_edit, profile, exercises } = await ctx.request(path);
    if (ctx.signal.aborted) return;
    panel.innerHTML = `<div class="stack">
      ${profile ? `<p class="notice">${esc(reviewLevels[profile.review_level])}. Согласие зафиксировано ${esc(date(profile.consent_recorded_at))}.</p>`
        : stateCard("Профиль здоровья не заполнен", "Для проверки упражнений нужны согласие и утверждённые ограничения.", "", "users")}
      ${can_edit ? `<form class="stack" id="health-profile">
        ${field("conditions", "Сведения со слов ученика, по одному в строке", {
          value: profile?.conditions.join("\n") || "", type: "textarea", attrs: "rows=4 maxlength=6440",
        })}
        <label class="field"><span>Загрузить сведения из TXT или JSON</span><input type="file" accept=".txt,.json" data-health-file></label>
        <p data-file-status role="status"></p>
        <div class="settings-grid">
          ${field("review_level", "Состояние допуска к практике", { value: profile?.review_level || "pending", options: Object.entries(reviewLevels) })}
          ${field("max_intensity", "Максимальная интенсивность по заключению специалиста", { value: profile?.max_intensity || "low", options: Object.entries(intensities) })}
        </div>
        ${field("blocked_tags", "Ограниченные метки из каталога, через запятую", { value: profile?.blocked_tags.join(", ") || "", attrs: "maxlength=1850" })}
        <label class="settings-check"><input type="checkbox" name="consent" required>
        Подтверждаю согласие ученика на хранение этих сведений.</label>
        ${formMessages}<div class="button-row"><button type="submit" class="button primary">Сохранить профиль</button>
        ${profile ? '<button type="button" class="button text-button" data-withdraw>Отозвать согласие</button>' : ""}</div>
      </form>` : profile ? `<dl class="profile-fields">
      <div><dt>Максимальная интенсивность</dt><dd>${esc(intensities[profile.max_intensity])}</dd></div>
      <div><dt>Ограниченные метки</dt><dd>${esc(profile.blocked_tags.join(", ") || "Не указаны")}</dd></div></dl>` : ""}
      <section class="stack"><h3>Проверка упражнений</h3>
      ${exercises.length ? `<form class="stack" id="health-check"><fieldset class="practice-catalog">
      <legend>Выберите упражнения из плана</legend>
      ${exercises.map((exercise) => `<label class="settings-check"><input type="checkbox" name="exercise" value="${esc(exercise.id)}">
      ${esc(exercise.title)} <small>${esc(intensities[exercise.intensity])}</small></label>`).join("")}
      </fieldset>${formMessages}<div><button type="submit" class="button secondary">Проверить</button></div>
      <div data-check-result aria-live="polite"></div></form>`
      : `<p class="notice">Каталог пуст. Упражнения добавляются в <a class="text-link" href="#${ctx.link("/asanas")}">атласе</a>.</p>`}</section>
      ${can_edit ? '<details data-audit><summary>Последние события доступа</summary><div data-audit-list></div></details>' : ""}
    </div>`;
    if (can_edit) bindProfile(panel.querySelector("#health-profile"), profile, path, ctx, () => {
      void showHealth(target, student, ctx, "Профиль сохранён.");
    });
    if (exercises.length) bindExerciseCheck(panel.querySelector("#health-check"), exercises, path, ctx);
    if (profile && can_edit) {
      panel.insertAdjacentHTML("beforeend", `<dialog aria-labelledby="withdraw-title"><form class="stack">
        <h3 id="withdraw-title">Удалить профиль здоровья?</h3>
        <p>Сведения и ограничения будут удалены. В журнале останется запись об отзыве согласия.</p>
        ${formMessages}<div class="button-row"><button type="button" class="button secondary" data-close autofocus>Отмена</button>
        <button type="submit" class="button primary">Отозвать согласие</button></div></form></dialog>`);
      const dialog = panel.querySelector("dialog");
      const opener = panel.querySelector("[data-withdraw]");
      opener.onclick = () => dialog.showModal();
      dialog.querySelector("[data-close]").onclick = () => dialog.close();
      dialog.addEventListener("close", () => opener.focus());
      bindForm(dialog.querySelector("form"), async () => {
        await ctx.request(path, { method: "DELETE", query: { version: profile.version } });
        if (!ctx.signal.aborted) {
          dialog.close();
          void showHealth(target, student, ctx, "Согласие отозвано. Профиль удалён.");
        }
      }, { signal: ctx.signal });
    }
    const audit = panel.querySelector("[data-audit]");
    if (audit) audit.ontoggle = async () => {
      if (!audit.open) return;
      const list = audit.querySelector("[data-audit-list]");
      list.innerHTML = loading;
      try {
        const entries = await ctx.request(`${path}/audit`);
        if (!ctx.signal.aborted) list.innerHTML = entries.length ? `<ul class="practice-results">${entries.map((entry) =>
          `<li>${esc(actions[entry.action] || entry.action)} · ${esc(entry.actor_name || "Пользователь удалён")} ·
          ${esc(date(entry.created_at, { dateStyle: "medium", timeStyle: "short" }))}</li>`).join("")}</ul>`
          : "<p>Событий пока нет.</p>";
      } catch (error) {
        if (!ctx.signal.aborted) list.textContent = error.message;
      }
    };
    if (feedback) target.querySelector('[role="status"][tabindex="-1"]').focus();
  } catch (error) {
    if (!ctx.signal.aborted) panel.innerHTML = loadError(error);
  }
}
