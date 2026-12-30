import { backLink, bindForm, date, esc, field, fieldProblem, formMessages, heading, loading, loadError, stateCard } from "../ui.js";
import { kinds } from "./atlas.js";
import { bindDraft, downloadClass, draftDialog } from "./class-draft.js";

const path = "/classes";
const pageSize = 20;

async function loadCatalog(ctx) {
  const first = await ctx.request("/asanas", { query: { limit: 50 } });
  const offsets = Array.from({ length: Math.max(0, Math.ceil(first.total / 50) - 1) }, (_, index) => (index + 1) * 50);
  const rest = await Promise.all(offsets.map((offset) => ctx.request("/asanas", { query: { limit: 50, offset } })));
  return new Map([first, ...rest].flatMap(({ items }) => items.map((item) => [item.id, item])));
}

function showList(target, ctx) {
  target.innerHTML = `${heading("Занятия", "", `<div class="button-row">
    <a class="button secondary" href="#${ctx.link("/asanas")}">Атлас асан</a>
    <a class="button primary" href="#${ctx.link(path + "/new")}">Новый план</a></div>`)}
    <section class="panel detail-body stack">
      <div class="button-row" aria-label="Виды планов">
        <button type="button" class="button secondary" data-class-filter="plans" aria-pressed="true">Планы</button>
        <button type="button" class="button secondary" data-class-filter="templates" aria-pressed="false">Шаблоны</button>
      </div>
      <div data-class-list>${loading}</div>
    </section>`;
  const panel = target.querySelector("[data-class-list]");
  const filters = [...target.querySelectorAll("[data-class-filter]")];
  let templates = false;
  let current = 0;
  async function load(offset = 0) {
    const request = ++current;
    panel.innerHTML = loading;
    try {
      const { items, has_more } = await ctx.request(path, { query: { is_template: templates, offset, limit: pageSize } });
      if (ctx.signal.aborted || request !== current) return;
      panel.innerHTML = items.length ? `<ul class="latest-list">${items.map((item) =>
        `<li><a href="#${ctx.link(`${path}/${item.id}`)}"><span class="row-copy"><strong>${esc(item.title)}</strong>
        <small>${item.target_minutes} мин · Версия ${item.version}</small></span></a></li>`).join("")}</ul>`
        : stateCard(templates ? "Шаблонов пока нет" : "Планов пока нет");
      if (offset || has_more) {
        panel.insertAdjacentHTML("beforeend", `<div class="pagination">
          <button type="button" class="button secondary" data-prev ${offset ? "" : "disabled"}>Назад</button>
          <button type="button" class="button secondary" data-next ${has_more ? "" : "disabled"}>Дальше</button></div>`);
        panel.querySelector("[data-prev]").onclick = () => void load(Math.max(0, offset - pageSize));
        panel.querySelector("[data-next]").onclick = () => void load(offset + pageSize);
      }
    } catch (error) {
      if (!ctx.signal.aborted && request === current) panel.innerHTML = loadError(error);
    }
  }
  for (const button of filters) button.onclick = () => {
    templates = button.dataset.classFilter === "templates";
    filters.forEach((item) => item.setAttribute("aria-pressed", String(item === button)));
    void load();
  };
  void load();
}

function blockRow(block, exercise) {
  const id = esc(block.id);
  return `<li class="class-block" data-block="${id}" data-exercise="${esc(block.exercise_id)}">
    <strong data-block-title>${esc(exercise?.title || "Упражнение удалено из атласа")}</strong>
    ${field(`minutes-${id}`, "Минуты", { value: block.minutes, type: "number", attrs: "required min=1 max=120" })}
    ${field(`note-${id}`, "Подсказка к блоку", { value: block.note, type: "textarea", attrs: "rows=2 maxlength=1000" })}
    <div class="button-row">
      <button type="button" class="button secondary" data-move="up">Выше</button>
      <button type="button" class="button secondary" data-move="down">Ниже</button>
      <button type="button" class="button text-button" data-remove>Убрать</button>
    </div></li>`;
}

function exerciseChecks(panel, checks, catalog) {
  const conflicts = checks.filter((check) => check.status === "blocked");
  panel.innerHTML = conflicts.length ? `<p class="notice">Проверьте блоки с ограничениями перед назначением.</p>
    <ul class="practice-results">${conflicts.map((check) => {
      const title = catalog.get(check.exercise_id)?.title || "Удалённое упражнение";
      const number = checks.findIndex((entry) => entry.block_id === check.block_id) + 1;
      return `<li><strong>${number}. ${esc(title)}</strong>
        ${check.reasons.map((reason) => `<p>${esc(reason)}</p>`).join("")}
        ${check.alternatives.length ? `<ul>${check.alternatives.map((exercise) =>
          `<li><button type="button" class="button text-button" data-replace="${esc(exercise.id)}"
            data-for="${esc(check.block_id)}">Заменить на «${esc(exercise.title)}»</button></li>`).join("")}</ul>` : ""}</li>`;
    }).join("")}</ul>` : '<p class="notice">По указанным ограничениям конфликтов не найдено.</p>';
}

function bindAssignment(panel, ctx, catalog, currentPlan, replaceBlock) {
  const form = panel.querySelector("form");
  const students = form.elements.student_id;
  const selectRow = form.querySelector("[data-students]");
  const listStatus = form.querySelector("[data-student-status]");
  const before = form.querySelector("[data-prev-students]");
  const after = form.querySelector("[data-next-students]");
  const result = form.querySelector("[data-checks]");
  let offset = 0;
  let loadingStudents = false;

  async function loadStudents(nextOffset) {
    if (loadingStudents) return;
    loadingStudents = true;
    selectRow.disabled = true;
    listStatus.textContent = "Загружаем учеников…";
    try {
      const entries = await ctx.request("/students", { query: { offset: nextOffset, limit: 26 } });
      if (ctx.signal.aborted) return;
      offset = nextOffset;
      students.replaceChildren(new Option("Выберите ученика", ""));
      for (const student of entries.slice(0, 25)) {
        if (student.is_active) students.add(new Option(student.full_name, student.id));
      }
      before.disabled = offset === 0;
      after.disabled = entries.length <= 25;
      result.textContent = "";
      listStatus.textContent = students.options.length === 1 ? "На этой странице нет активных учеников." : "";
    } catch (error) {
      if (!ctx.signal.aborted) listStatus.textContent = error.message;
    } finally {
      loadingStudents = false;
      selectRow.disabled = false;
    }
  }
  before.onclick = () => void loadStudents(Math.max(0, offset - 25));
  after.onclick = () => void loadStudents(offset + 25);
  students.onchange = () => { result.textContent = ""; };
  result.onclick = (event) => {
    const button = event.target.closest("[data-replace]");
    if (button) replaceBlock(button.dataset.for, button.dataset.replace);
  };
  bindForm(form, async ({ student_id }, submitter) => {
    if (!student_id) throw fieldProblem("student_id", "Выберите ученика.");
    const plan = currentPlan();
    const action = submitter?.value === "assign" ? "assignments" : "safety-check";
    const endpoint = `${path}/${plan.id}/${action}`;
    result.innerHTML = loading;
    try {
      const response = await ctx.request(endpoint, { method: "POST", body: { student_id, version: plan.version } });
      if (ctx.signal.aborted) return;
      if (action === "safety-check") exerciseChecks(result, response, catalog);
      else result.innerHTML = `<p class="notice">План назначен. Сохранена версия ${response.class_version}.</p>
        <a class="text-link" href="#${ctx.link(`/students/${student_id}/assignments/${response.id}`)}">Открыть назначение</a>`;
    } catch (error) {
      if (ctx.signal.aborted) return;
      if (error.checks) exerciseChecks(result, error.checks, catalog);
      else {
        result.textContent = "";
        throw error;
      }
    }
  }, { signal: ctx.signal });
  void loadStudents(0);
}

function showEditor(target, ctx, existing, catalog, copy) {
  const original = copy ? null : existing;
  let saved = original;
  const title = copy ? "" : existing?.title;
  const action = original ? `<a class="button secondary" href="#${ctx.link(`${path}/${original.id}/copy`)}">
    ${original.is_template ? "Создать план из шаблона" : "Скопировать план"}</a>` : "";
  const headingText = copy ? "Новый план из копии" : original ? original.is_template ? "Шаблон занятия" : "План занятия" : "Новый план";
  target.innerHTML = `${heading(headingText, "", action)}
    <section class="panel detail-body stack">${backLink(ctx.link(path), "К занятиям")}
      <form class="stack" id="class-editor">
        <div class="settings-grid">
          ${field("title", "Название", { value: title, attrs: "required maxlength=160" })}
          ${field("target_minutes", "Целевая длительность, мин", { value: existing?.target_minutes || 60, type: "number", attrs: "required min=1 max=360" })}
        </div>
        ${field("objective", "Цель занятия", { value: existing?.objective, type: "textarea", attrs: "maxlength=1000 rows=2" })}
        <label class="settings-check"><input type="checkbox" name="is_template" ${original?.is_template ? "checked" : ""}>Сохранить как шаблон</label>
        <div class="button-row"><h2>Последовательность</h2>
          ${catalog.size ? '<button type="button" class="button secondary" data-open-draft>AI-черновик</button>' : ""}</div>
        <p data-duration role="status"></p>
        <ol class="class-blocks" data-blocks>${(existing?.blocks || []).map((block) => blockRow(block, catalog.get(block.exercise_id))).join("")}</ol>
        ${catalog.size ? `<div class="class-add">
          ${field("exercise", "Упражнение из атласа", { options: [...catalog.values()].map((item) => [item.id, `${item.title} · ${kinds[item.kind]}`]) })}
          <button type="button" class="button secondary" data-add-block>Добавить блок</button></div>`
          : `<p class="notice">Добавьте упражнения в <a class="text-link" href="#${ctx.link("/asanas")}">атлас</a>.</p>`}
        ${formMessages}<div class="button-row"><button type="submit" class="button primary">Сохранить</button>
          ${original ? '<button type="button" class="button secondary" data-export>Скачать сохранённый план (TXT)</button>' : ""}
          <p data-plan-saved role="status"></p></div>
      </form>
    </section>${catalog.size ? draftDialog : ""}
    ${original ? `<section class="panel detail-body stack" id="class-assignment"><h2>Проверка и назначение</h2>
      <p class="notice" data-assignment-state hidden></p>
      <form class="stack"><fieldset class="stack" data-assignment-input>
        <fieldset class="stack" data-students><legend class="sr-only">Выбор ученика</legend>
          ${field("student_id", "Ученик", { options: [["", "Выберите ученика"]], attrs: "required" })}
          <div class="button-row">
            <button type="button" class="button secondary" data-prev-students disabled>Предыдущие ученики</button>
            <button type="button" class="button secondary" data-next-students disabled>Следующие ученики</button>
          </div><p data-student-status role="status"></p>
        </fieldset>
        ${formMessages}<div class="button-row">
          <button type="submit" class="button secondary" value="check">Проверить ограничения</button>
          <button type="submit" class="button primary" value="assign">Назначить</button>
        </div></fieldset><div data-checks aria-live="polite"></div></form></section>` : ""}`;

  const form = target.querySelector("#class-editor");
  const blocks = form.querySelector("[data-blocks]");
  const duration = form.querySelector("[data-duration]");
  const feedback = form.querySelector("[data-plan-saved]");
  const assignment = target.querySelector("#class-assignment");
  const exportButton = form.querySelector("[data-export]");
  let edits = 0;
  let savedEdits = 0;

  function updateAssignment() {
    if (!assignment) return;
    const reason = edits !== savedEdits ? "Сохраните изменения, чтобы проверить план." :
      saved.is_template ? "Создайте план из шаблона, чтобы назначить занятие." :
      !saved.blocks.length ? "Добавьте хотя бы один блок." : "";
    assignment.querySelector("[data-assignment-input]").disabled = Boolean(reason);
    const notice = assignment.querySelector("[data-assignment-state]");
    notice.hidden = !reason;
    notice.textContent = reason;
  }

  function updateDuration() {
    const minutes = [...blocks.querySelectorAll("input[type=number]")].reduce((sum, input) => sum + Number(input.value), 0);
    duration.textContent = `${minutes} из ${Number(form.elements.target_minutes.value)} мин · Блоков ${blocks.children.length}`;
    [...blocks.children].forEach((row) => {
      row.querySelector('[data-move="up"]').disabled = !row.previousElementSibling;
      row.querySelector('[data-move="down"]').disabled = !row.nextElementSibling;
    });
    const add = form.querySelector("[data-add-block]");
    if (add) add.disabled = blocks.children.length >= 50;
  }

  function changed() {
    edits += 1;
    feedback.textContent = "";
    if (assignment) assignment.querySelector("[data-checks]").textContent = "";
    updateDuration();
    updateAssignment();
  }

  form.addEventListener("input", (event) => {
    if (event.target.name !== "exercise") changed();
  }, { signal: ctx.signal });
  const add = form.querySelector("[data-add-block]");
  if (add) add.onclick = () => {
    if (blocks.children.length >= 50) return;
    const exercise_id = form.elements.exercise.value;
    blocks.insertAdjacentHTML("beforeend", blockRow({ id: crypto.randomUUID(), exercise_id, minutes: 5 }, catalog.get(exercise_id)));
    blocks.lastElementChild.querySelector("input").focus();
    changed();
  };
  blocks.onclick = (event) => {
    const button = event.target.closest("button");
    if (!button) return;
    const row = button.closest("[data-block]");
    if (button.dataset.move === "up" && row.previousElementSibling) row.previousElementSibling.before(row);
    if (button.dataset.move === "down" && row.nextElementSibling) row.nextElementSibling.after(row);
    if (button.hasAttribute("data-remove")) {
      const next = row.nextElementSibling || row.previousElementSibling;
      row.remove();
      (next?.querySelector("input") || add || form.elements.title).focus();
    } else row.querySelector("input").focus();
    changed();
  };

  bindForm(form, async (values) => {
    const versionToSave = edits;
    if (!values.title.trim()) throw fieldProblem("title", "Введите название плана.");
    const sequence = [...blocks.children].map((row) => ({
      id: row.dataset.block, exercise_id: row.dataset.exercise,
      minutes: Number(values[`minutes-${row.dataset.block}`]), note: values[`note-${row.dataset.block}`],
    }));
    if (sequence.reduce((sum, block) => sum + block.minutes, 0) > 360) {
      throw new Error("Суммарная длительность должна быть не больше 360 минут.");
    }
    const body = {
      title: values.title, target_minutes: Number(values.target_minutes), objective: values.objective,
      is_template: Boolean(values.is_template), blocks: sequence,
      ...(saved ? { version: saved.version } : {}),
    };
    const updated = await ctx.request(saved ? `${path}/${saved.id}` : path, { method: saved ? "PUT" : "POST", body });
    if (ctx.signal.aborted) return;
    if (!saved) ctx.go(ctx.link(`${path}/${updated.id}`), { replace: true });
    else {
      saved = updated;
      savedEdits = versionToSave;
      feedback.textContent = `Сохранена версия ${updated.version}.`;
      updateAssignment();
    }
  }, { signal: ctx.signal });
  updateDuration();
  updateAssignment();
  if (catalog.size) bindDraft(target, form, catalog, ctx, () => saved, (proposal) => {
    blocks.innerHTML = proposal.map((block) => blockRow(block, catalog.get(block.exercise_id))).join("");
    changed();
    feedback.textContent = "Черновик добавлен в редактор.";
  });
  if (exportButton) exportButton.onclick = async () => {
    exportButton.disabled = true;
    feedback.textContent = "";
    try {
      const { id, version } = saved;
      await downloadClass(ctx, `${path}/${id}/export`, `class-${id}-v${version}.txt`, { version });
    } catch (error) {
      if (!ctx.signal.aborted) feedback.textContent = error.message;
    } finally {
      exportButton.disabled = false;
    }
  };
  if (assignment) bindAssignment(assignment, ctx, catalog, () => saved, (blockId, exerciseId) => {
    const row = [...blocks.children].find((item) => item.dataset.block === blockId);
    if (!row) return;
    const exercise = catalog.get(exerciseId);
    if (!exercise) return;
    row.dataset.exercise = exerciseId;
    row.querySelector("[data-block-title]").textContent = exercise.title;
    row.querySelector("input").focus();
    changed();
  });
}

export async function showClasses(target, route, ctx) {
  if (route.view === "list") return showList(target, ctx);
  target.innerHTML = `${heading("Занятия")}<section class="panel" data-plan>${loading}</section>`;
  try {
    const [existing, catalog] = await Promise.all([
      route.id ? ctx.request(`${path}/${route.id}`) : null,
      loadCatalog(ctx),
    ]);
    if (!ctx.signal.aborted) showEditor(target, ctx, existing, catalog, route.view === "copy");
  } catch (error) {
    if (!ctx.signal.aborted) target.querySelector("[data-plan]").innerHTML = loadError(error, backLink(ctx.link(path), "К занятиям"));
  }
}

export async function showClassAssignments(target, student, route, ctx) {
  const view = `/students/${student.id}/assignments`;
  const endpoint = `/students/${student.id}/class-assignments`;
  target.innerHTML = `<div class="detail-body stack">${backLink(ctx.link(route.assignment ? view : `/students/${student.id}`), "Назад")}
    <h2>Назначенные занятия</h2><div data-assigned>${loading}</div></div>`;
  const panel = target.querySelector("[data-assigned]");
  async function load(offset = 0) {
    panel.innerHTML = loading;
    try {
      if (route.assignment) {
        const entry = await ctx.request(`${endpoint}/${route.assignment}`);
        if (ctx.signal.aborted) return;
        const exercises = new Map(entry.exercises.map((exercise) => [exercise.id, exercise]));
        panel.innerHTML = `<div class="stack"><h3>${esc(entry.title)}</h3>
          <p>Версия ${entry.class_version} · Назначено ${esc(date(entry.created_at))}</p>
          ${entry.plan.objective ? `<p>${esc(entry.plan.objective)}</p>` : ""}
          <ol class="assigned-blocks">${entry.plan.blocks.map((block) => `<li><strong>${esc(exercises.get(block.exercise_id)?.title)}</strong>
            <span> · ${block.minutes} мин</span>${block.note ? `<p>${esc(block.note)}</p>` : ""}</li>`).join("")}</ol>
          <div class="button-row"><a class="text-link" href="#${ctx.link(`${path}/${entry.class_id}`)}">Открыть текущий план</a>
          <button type="button" class="button secondary" data-export>Скачать назначенный план (TXT)</button></div>
          <p role="status" data-export-status></p></div>`;
        const button = panel.querySelector("[data-export]");
        button.onclick = async () => {
          button.disabled = true;
          const status = panel.querySelector("[data-export-status]");
          status.textContent = "";
          try {
            await downloadClass(ctx, `${endpoint}/${entry.id}/export`, `assignment-${entry.id}.txt`);
          } catch (error) {
            if (!ctx.signal.aborted) status.textContent = error.message;
          } finally {
            button.disabled = false;
          }
        };
        return;
      }
      const { items, has_more } = await ctx.request(endpoint, { query: { offset, limit: pageSize } });
      if (ctx.signal.aborted) return;
      panel.innerHTML = items.length ? `<ul class="latest-list">${items.map((item) =>
        `<li><a href="#${ctx.link(`${view}/${item.id}`)}"><span class="row-copy"><strong>${esc(item.title)}</strong>
        <small>${esc(date(item.created_at))} · версия ${item.class_version}</small></span></a></li>`).join("")}</ul>`
        : stateCard("Назначений пока нет");
      if (offset || has_more) {
        panel.insertAdjacentHTML("beforeend", `<div class="pagination">
          <button type="button" class="button secondary" data-prev ${offset ? "" : "disabled"}>Назад</button>
          <button type="button" class="button secondary" data-next ${has_more ? "" : "disabled"}>Дальше</button></div>`);
        panel.querySelector("[data-prev]").onclick = () => void load(Math.max(0, offset - pageSize));
        panel.querySelector("[data-next]").onclick = () => void load(offset + pageSize);
      }
    } catch (error) {
      if (!ctx.signal.aborted) panel.innerHTML = loadError(error);
    }
  }
  await load();
}
