import { bindForm, date, esc, field, fieldProblem, formMessages, heading, loading, loadError } from "../ui.js";

const settingsPath = "/studio/settings";
const numbers = new Intl.NumberFormat("ru-RU");

function showForm(panel, data, models, ctx) {
  const saved = data.config;
  const providers = [["none", "Цитаты из библиотеки"], ["ollama", "Ollama"]];
  const backends = [["keywords", "Поиск по словам"], ["pgvector", "pgvector и слова"], ["faiss", "FAISS и слова"]];
  const agents = [["tutor", "Репетитор"], ["summary", "Краткая выжимка"]];
  const modelOptions = [...new Set([saved.llm_model, ...models.models].filter(Boolean))].map((model) => [model, model]);
  const status = models.ollama_available ? "Ollama на связи" : "Ollama пока недоступна";
  panel.innerHTML = `<form class="stack">
    <section class="panel detail-body stack"><h2>Поиск и модель</h2>
      <p class="notice">${status}. Модель векторизации ${esc(models.embedding_model)}.</p>
      <div class="settings-grid">
        ${field("search_backend", "Поисковый движок", { value: saved.search_backend, options: backends })}
        ${field("llm_provider", "Режим ответа", { value: saved.llm_provider, options: providers })}
        ${field("llm_model", "Модель Ollama", { value: saved.llm_model, options: [["", "Выберите модель"], ...modelOptions] })}
        ${field("agent", "Агент", { value: saved.agent, options: agents })}
      </div>
    </section>
    <section class="panel detail-body stack"><h2>Токены</h2>
      <dl class="profile-fields" data-usage></dl>
      <div class="settings-grid">
        ${field("context_tokens", "Размер контекста", { value: saved.context_tokens, type: "number", attrs: "required min=2048 max=16384" })}
        ${field("max_output_tokens", "Токенов в ответе", { value: saved.max_output_tokens, type: "number", attrs: "required min=64 max=2048" })}
        ${field("monthly_token_limit", "Месячный лимит", { value: saved.monthly_token_limit, type: "number", attrs: "required min=0 max=100000000" })}
      </div>
    </section>
    <section class="panel detail-body stack"><h2>Расписание</h2>
      ${field("timezone", "Часовой пояс студии", { value: saved.timezone, attrs: 'required maxlength=80 list="studio-timezones"' })}
      <datalist id="studio-timezones"><option value="UTC"></option>${(Intl.supportedValuesOf?.("timeZone") || ["Europe/Moscow"])
        .map((zone) => `<option value="${esc(zone)}"></option>`).join("")}</datalist>
    </section>
    <section class="panel detail-body stack"><h2>Здоровье учеников</h2>
      <label class="settings-check"><input type="checkbox" name="teacher_health_access" ${saved.teacher_health_access ? "checked" : ""}>
      Разрешить преподавателям просмотр ограничений и проверку упражнений</label>
      <div><a class="button secondary" href="#${ctx.link("/asanas")}">Управлять атласом</a></div>
    </section>
    ${formMessages}<div class="button-row"><button type="submit" class="button primary">Сохранить настройки</button>
    <p role="status" data-saved></p></div>
  </form>`;
  const form = panel.querySelector("form");
  const notice = form.querySelector("[data-saved]");
  const mode = form.elements.llm_provider;
  const llm = form.elements.llm_model;
  const agent = form.elements.agent;
  const usage = form.querySelector("[data-usage]");
  let version = data.version;

  function showUsage(entry) {
    const month = date(entry.month + "T12:00:00", { month: "long", year: "numeric" });
    const { input_tokens, output_tokens, requests } = entry.usage;
    usage.innerHTML = `<div><dt>Период</dt><dd>${esc(month)}</dd></div>
    <div><dt>Входные токены</dt><dd>${numbers.format(input_tokens)}</dd></div>
    <div><dt>Выходные токены</dt><dd>${numbers.format(output_tokens)}</dd></div>
    <div><dt>Запросы к модели</dt><dd>${numbers.format(requests)}</dd></div>`;
  }
  showUsage(data);

  function syncModelFields() {
    llm.disabled = mode.value === "none";
    agent.disabled = llm.disabled;
  }
  mode.onchange = syncModelFields;
  syncModelFields();
  if (!models.faiss_available && saved.search_backend !== "faiss") {
    const option = form.elements.search_backend.querySelector('[value="faiss"]');
    option.disabled = true;
    option.textContent = "FAISS требует установки на сервере";
  }
  form.addEventListener("input", () => { notice.textContent = ""; }, { signal: ctx.signal });

  bindForm(form, async (values) => {
    notice.textContent = "";
    if (mode.value === "ollama" && !llm.value) throw fieldProblem("llm_model", "Выберите модель из списка.");
    if (Number(values.max_output_tokens) + 1024 > Number(values.context_tokens)) {
      throw fieldProblem("context_tokens", "Оставьте не менее 1024 токенов для вопроса и материалов.");
    }
    const config = {
      search_backend: values.search_backend,
      llm_provider: mode.value,
      llm_model: llm.value,
      agent: agent.value,
      context_tokens: Number(values.context_tokens),
      max_output_tokens: Number(values.max_output_tokens),
      monthly_token_limit: Number(values.monthly_token_limit),
      timezone: values.timezone.trim(),
      teacher_health_access: Boolean(values.teacher_health_access),
      exercises: saved.exercises,
    };
    const updated = await ctx.request(settingsPath, { method: "PUT", body: { version, config } });
    if (ctx.signal.aborted) return;
    version = updated.version;
    showUsage(updated);
    notice.textContent = "Настройки сохранены.";
  }, { signal: ctx.signal });
}

export async function showSettings(target, ctx) {
  target.innerHTML = `${heading("Настройки", ctx.studio.name)}<div class="stack" id="settings">${loading}</div>`;
  const panel = target.querySelector("#settings");
  try {
    const [data, models] = await Promise.all([ctx.request(settingsPath), ctx.request("/studio/ai-models")]);
    if (!ctx.signal.aborted) showForm(panel, data, models, ctx);
  } catch (error) {
    if (!ctx.signal.aborted) panel.innerHTML = loadError(error);
  }
}
