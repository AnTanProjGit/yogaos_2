import { backLink, bindForm, esc, field, fieldProblem, formMessages, heading, loading, loadError, stateCard } from "../ui.js";
import { adminRoles } from "../session.js";

const atlas = "/asanas";
export const kinds = { asana: "Асана", breathing: "Дыхание", meditation: "Медитация", relaxation: "Релаксация" };
const levels = { beginner: "Начальный", intermediate: "Средний", advanced: "Продвинутый" };
const intensities = { low: "Низкая", moderate: "Средняя", high: "Высокая" };
const pageSize = 20;

function listAtlas(target, ctx) {
  const action = adminRoles.has(ctx.studio.role) ?
    `<a class="button primary" href="#${ctx.link(atlas + "/new")}">Добавить упражнение</a>` : "";
  target.innerHTML = `${heading("Атлас асан", "", action)}
    <section class="panel detail-body stack">${backLink(ctx.link("/classes"), "К занятиям")}
      <form class="stack"><div class="settings-grid">
        ${field("q", "Название", { type: "search", attrs: 'maxlength=160 placeholder="На любом из трёх языков"' })}
        ${field("kind", "Тип", { options: [["", "Все типы"], ...Object.entries(kinds)] })}
        ${field("level", "Уровень", { options: [["", "Все уровни"], ...Object.entries(levels)] })}
      </div><div><button type="submit" class="button secondary">Найти</button></div></form>
      <div data-atlas-results>${loading}</div>
    </section>`;
  const form = target.querySelector("form");
  const results = target.querySelector("[data-atlas-results]");
  let filter = {};
  let request = 0;
  async function load(offset = 0) {
    const active = ++request;
    results.innerHTML = loading;
    try {
      const { items, total } = await ctx.request(atlas, { query: { ...filter, offset, limit: pageSize } });
      if (ctx.signal.aborted || active !== request) return;
      results.innerHTML = items.length ? `<ul class="latest-list">${items.map((item) =>
        `<li><a href="#${ctx.link(`${atlas}/${item.id}`)}"><span class="row-copy">
        <strong>${esc(item.title)}</strong><small>${kinds[item.kind]} · ${levels[item.level]}</small></span></a></li>`).join("")}</ul>`
        : stateCard("Упражнения не найдены", "Измените фильтры или добавьте упражнение в атлас.");
      if (total > pageSize) {
        results.insertAdjacentHTML("beforeend", `<nav class="pagination" aria-label="Страницы атласа">
          <button type="button" class="button secondary" data-before ${offset ? "" : "disabled"}>Назад</button>
          <span>${Math.floor(offset / pageSize) + 1} / ${Math.ceil(total / pageSize)}</span>
          <button type="button" class="button secondary" data-next ${offset + pageSize < total ? "" : "disabled"}>Дальше</button></nav>`);
        results.querySelector("[data-before]").onclick = () => void load(Math.max(0, offset - pageSize));
        results.querySelector("[data-next]").onclick = () => void load(offset + pageSize);
      }
    } catch (error) {
      if (!ctx.signal.aborted && active === request) results.innerHTML = loadError(error);
    }
  }
  form.onsubmit = (event) => {
    event.preventDefault();
    filter = Object.fromEntries([...new FormData(form)].filter(([, value]) => value));
    void load();
  };
  void load();
}

function formAtlas(target, ctx, exercise, version) {
  const destination = exercise ? `${atlas}/${exercise.id}` : atlas;
  const item = exercise || {};
  const id = item.id || crypto.randomUUID();
  target.innerHTML = `${heading(exercise ? "Правка упражнения" : "Новое упражнение")}
    <section class="panel detail-body stack">${backLink(ctx.link(destination), "Назад")}
    <form class="stack"><div class="settings-grid">
      ${field("title", "Название на русском", { value: item.title, attrs: "required maxlength=160" })}
      ${field("english_name", "Название на английском", { value: item.english_name, attrs: "maxlength=160" })}
      ${field("sanskrit_name", "Название на санскрите", { value: item.sanskrit_name, attrs: "maxlength=160" })}
      ${field("kind", "Тип", { value: item.kind || "asana", options: Object.entries(kinds) })}
      ${field("level", "Сложность", { value: item.level || "beginner", options: Object.entries(levels) })}
      ${field("intensity", "Интенсивность", { value: item.intensity || "low", options: Object.entries(intensities) })}
      ${field("group", "Группа вариантов", { value: item.group, attrs: "required maxlength=60" })}
      ${field("tags", "Метки ограничений через запятую", { value: item.tags?.join(", "), attrs: "required maxlength=1220" })}
    </div>
    ${field("technique", "Техника и дыхание", { value: item.technique, type: "textarea", attrs: "rows=5 maxlength=4000" })}
    ${field("props", "Реквизит через запятую", { value: item.props?.join(", "), attrs: "maxlength=1610" })}
    <p class="notice">Укажите одну группу для вариантов упражнения. Метки должны совпадать с ограничениями в карточках учеников.</p>
    ${formMessages}<div><button type="submit" class="button primary">Сохранить упражнение</button></div></form></section>`;
  bindForm(target.querySelector("form"), async (values) => {
    const parts = (value) => value.split(",").map((part) => part.trim()).filter(Boolean);
    const tags = parts(values.tags);
    const props = parts(values.props);
    if (!values.title.trim()) throw fieldProblem("title", "Введите название.");
    if (!values.group.trim()) throw fieldProblem("group", "Укажите группу.");
    if (!tags.length || tags.length > 20 || tags.some((tag) => tag.length > 60)) {
      throw fieldProblem("tags", "Введите от 1 до 20 меток длиной до 60 символов.");
    }
    if (props.length > 10 || props.some((prop) => prop.length > 160)) {
      throw fieldProblem("props", "Укажите до 10 наименований длиной до 160 символов.");
    }
    const saved = await ctx.request(destination, {
      method: exercise ? "PUT" : "POST", body: { version, exercise: { ...values, id, tags, props } },
    });
    if (!ctx.signal.aborted) ctx.go(ctx.link(`${atlas}/${saved.exercise.id}`), { replace: true });
  }, { signal: ctx.signal });
}

function readAtlas(target, ctx, { exercise, alternatives, version }) {
  const destination = `${atlas}/${exercise.id}`;
  const canEdit = adminRoles.has(ctx.studio.role);
  const action = canEdit ? `<a class="button primary" href="#${ctx.link(destination + "/edit")}">Редактировать</a>` : "";
  target.innerHTML = `${heading(exercise.title, [exercise.english_name, exercise.sanskrit_name].filter(Boolean).join(" · "), action)}
    <section class="panel detail-body stack">${backLink(ctx.link(atlas), "К атласу")}
      <dl class="profile-fields">
        <div><dt>Тип и сложность</dt><dd>${kinds[exercise.kind]} · ${levels[exercise.level]}</dd></div>
        <div><dt>Интенсивность</dt><dd>${intensities[exercise.intensity]}</dd></div>
        <div><dt>Реквизит</dt><dd>${esc(exercise.props.join(", ") || "Не указан")}</dd></div>
        <div><dt>Метки</dt><dd>${esc(exercise.tags.join(", "))}</dd></div>
        ${exercise.technique ? `<div class="long-field"><dt>Техника и дыхание</dt><dd>${esc(exercise.technique)}</dd></div>` : ""}
      </dl>
      ${alternatives.length ? `<h2>Варианты в атласе</h2><ul class="latest-list">${alternatives.map((item) =>
        `<li><a href="#${ctx.link(`${atlas}/${item.id}`)}">${esc(item.title)}</a></li>`).join("")}</ul>` : ""}
      ${canEdit ? `<div><button class="button text-button" type="button" data-delete>Удалить из атласа</button></div>
        <dialog aria-labelledby="atlas-delete"><form class="stack"><h2 id="atlas-delete">Удалить упражнение?</h2>
        <p>Перед новым назначением понадобится заменить это упражнение в планах, где оно используется.</p>
        ${formMessages}<div class="button-row"><button type="button" class="button secondary" data-close autofocus>Отмена</button>
        <button type="submit" class="button primary">Удалить</button></div></form></dialog>` : ""}
    </section>`;
  if (!canEdit) return;
  const dialog = target.querySelector("dialog");
  const opener = target.querySelector("[data-delete]");
  opener.onclick = () => dialog.showModal();
  dialog.querySelector("[data-close]").onclick = () => dialog.close();
  dialog.addEventListener("close", () => opener.focus());
  bindForm(dialog.querySelector("form"), async () => {
    await ctx.request(destination, { method: "DELETE", query: { version } });
    if (!ctx.signal.aborted) ctx.go(ctx.link(atlas), { replace: true });
  }, { signal: ctx.signal });
}

export async function showAtlas(target, route, ctx) {
  if (route.view === "list") return listAtlas(target, ctx);
  target.innerHTML = `${heading("Атлас асан")}<section class="panel" data-atlas>${loading}</section>`;
  const panel = target.querySelector("[data-atlas]");
  const editing = ["new", "edit"].includes(route.view);
  try {
    if (editing && !adminRoles.has(ctx.studio.role)) {
      panel.innerHTML = stateCard("Нужны права администратора", "", backLink(ctx.link(atlas), "К атласу"));
      return;
    }
    const detail = route.id ? await ctx.request(`${atlas}/${route.id}`)
      : await ctx.request(atlas, { query: { limit: 1 } });
    if (ctx.signal.aborted) return;
    if (editing) formAtlas(target, ctx, detail.exercise, detail.version);
    else readAtlas(target, ctx, detail);
  } catch (error) {
    if (!ctx.signal.aborted) panel.innerHTML = loadError(error, backLink(ctx.link(atlas), "К атласу"));
  }
}
