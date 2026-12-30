import { adminRoles } from "../session.js";
import { backLink, bindForm, date, esc, field, fieldProblem, formMessages, heading, loading, loadError, stateCard } from "../ui.js";
import { groupWorkspace } from "./group-work.js";
import { bindPaymentForms, paymentForm } from "./participation.js";

const path = "/schedules";
const pageSize = 25;
const labels = { confirmed: "Подтверждена", waitlisted: "Лист ожидания", cancelled: "Отменена" };
const attendance = [["", "Не отмечено"], ["present", "Присутствовал"], ["absent", "Отсутствовал"]];

function showTime(value, timeZone, full = false) {
  const options = full ? { dateStyle: "medium", timeStyle: "short", timeZone } : { timeStyle: "short", timeZone };
  return esc(date(value, options));
}

function controls(label) {
  return `<div class="button-row" aria-label="${label}">
    <button class="button secondary" type="button" data-prev disabled>Назад</button>
    <button class="button secondary" type="button" data-next disabled>Дальше</button></div>`;
}

function bindPager(panel, offset, more, load) {
  const previous = panel.querySelector("[data-prev]");
  const next = panel.querySelector("[data-next]");
  previous.disabled = !offset;
  next.disabled = !more;
  previous.onclick = () => void load(Math.max(0, offset - pageSize));
  next.onclick = () => void load(offset + pageSize);
}

function showCalendar(target, ctx) {
  const action = adminRoles.has(ctx.studio.role) ?
    `<a class="button primary" href="#${ctx.link(path + "/new")}">Добавить занятие</a>` : "";
  target.innerHTML = `${heading("Расписание", "", action)}
    <section class="panel detail-body stack schedule-stack">
      <form class="schedule-filters">
        ${field("start", "С даты", { type: "date" })}
        ${field("days", "Период", { value: "7", options: [["1", "День"], ["7", "Неделя"], ["31", "31 день"]] })}
        <button type="submit" class="button secondary">Показать</button>
      </form><p data-calendar-zone></p><div data-calendar>${loading}</div>
    </section>`;
  const form = target.querySelector("form");
  const panel = target.querySelector("[data-calendar]");
  const zone = target.querySelector("[data-calendar-zone]");
  let filter = { days: 7 };
  let sequence = 0;
  async function load(offset = 0) {
    const request = ++sequence;
    panel.innerHTML = loading;
    try {
      const { items, timezone, start, has_more } = await ctx.request(path, { query: { ...filter, offset, limit: pageSize } });
      if (ctx.signal.aborted || request !== sequence) return;
      if (!filter.start) form.elements.start.value = start;
      zone.textContent = timezone;
      const grouped = new Map();
      for (const item of items) {
        const day = date(item.starts_at, { weekday: "long", day: "numeric", month: "long", timeZone: timezone });
        if (!grouped.has(day)) grouped.set(day, []);
        grouped.get(day).push(item);
      }
      panel.innerHTML = items.length ? [...grouped].map(([day, entries]) => `<section class="schedule-day"><h3>${esc(day)}</h3>
        <ul class="latest-list">${entries.map((item) => `<li><a href="#${ctx.link(`${path}/${item.id}`)}">
          <span class="row-copy"><strong>${showTime(item.starts_at, timezone)} · ${esc(item.title)}</strong>
          <small>${esc(item.instructor_name)} · ${esc(item.room)} · до ${showTime(item.ends_at, timezone)}</small></span>
          <span class="pill ${item.cancelled_at ? "warning" : "neutral"}">
            ${item.cancelled_at ? "Отменено" : `${item.confirmed} / ${item.capacity}`}</span></a></li>`).join("")}</ul></section>`).join("")
        : stateCard("На эти даты занятий нет");
      if (offset || has_more) {
        panel.insertAdjacentHTML("beforeend", controls("Страницы расписания"));
        bindPager(panel, offset, has_more, load);
      }
    } catch (error) {
      if (!ctx.signal.aborted && request === sequence) panel.innerHTML = loadError(error);
    }
  }
  form.onsubmit = (event) => {
    event.preventDefault();
    const { start, days } = Object.fromEntries(new FormData(form));
    filter = start ? { start, days } : { days };
    void load();
  };
  void load();
}

function bindPicker(container, ctx, requestItems, getLabel, prompt, selectEntry = () => {}) {
  const select = container.querySelector("select");
  const status = container.querySelector("[role=status]");
  const prev = container.querySelector("[data-prev]");
  const next = container.querySelector("[data-next]");
  let entries = new Map();
  let pending = false;
  select.onchange = () => selectEntry(entries.get(select.value));
  async function load(offset = 0) {
    if (pending) return;
    pending = true;
    select.disabled = true;
    status.textContent = "Загружаем…";
    try {
      const { items, more } = await requestItems(offset);
      if (ctx.signal.aborted) return;
      const preferred = select.value;
      entries = new Map(items.map((item) => [item.id, item]));
      select.replaceChildren(new Option(prompt, ""), ...items.map((item) => new Option(getLabel(item), item.id)));
      select.value = entries.has(preferred) ? preferred : "";
      selectEntry(entries.get(select.value));
      prev.disabled = !offset;
      next.disabled = !more;
      status.textContent = items.length ? "" : "На этой странице нет вариантов.";
      prev.onclick = () => void load(Math.max(0, offset - pageSize));
      next.onclick = () => void load(offset + pageSize);
    } catch (error) {
      if (!ctx.signal.aborted) {
        status.innerHTML = esc(error.message) + ' <button class="button text-button" type="button" data-load-again>Повторить</button>';
        status.querySelector("[data-load-again]").onclick = () => void load(offset);
      }
    } finally {
      pending = false;
      select.disabled = false;
    }
  }
  void load();
  return () => entries.get(select.value);
}

function picker(name, label) {
  return `<div class="schedule-picker stack" data-picker="${name}">
    ${field(name, label, { options: [["", "Выберите…"]], attrs: "required" })}
    ${controls(`Страницы — ${label}`)}<p role="status"></p></div>`;
}

function plusMinutes(value, minutes) {
  const instant = Date.parse(value + "Z");
  return Number.isFinite(instant) ? new Date(instant + minutes * 60_000).toISOString().slice(0, 16) : "";
}

function createForm(target, ctx, timezone) {
  target.innerHTML = `${heading("Новое занятие")}
    <section class="panel detail-body stack schedule-stack">${backLink(ctx.link(path), "К расписанию")}
      <form class="stack schedule-stack">
        <div class="settings-grid">${picker("class_id", "Сохранённый план")}${picker("instructor_id", "Преподаватель")}</div>
        <div class="settings-grid">
          ${field("starts_at", "Начало", { type: "datetime-local", attrs: "required" })}
          ${field("ends_at", "Окончание", { type: "datetime-local", attrs: "required" })}
          ${field("room", "Зал", { attrs: "required maxlength=160" })}
          ${field("capacity", "Мест", { type: "number", value: 10, attrs: "required min=1 max=100" })}
          ${field("occurrences", "Количество еженедельных занятий", { type: "number", value: 1, attrs: "required min=1 max=12" })}
        </div><p>Часовой пояс студии · ${esc(timezone)}</p>
        <label class="settings-check"><input type="checkbox" name="waitlist_enabled" checked>Включить лист ожидания</label>
        ${formMessages}<div><button type="submit" class="button primary">Создать занятие</button></div>
      </form>
    </section>`;
  const form = target.querySelector("form");
  const getPlan = bindPicker(form.querySelector('[data-picker="class_id"]'), ctx, async (offset) => {
    const result = await ctx.request("/classes", { query: { is_template: false, offset, limit: pageSize } });
    return { items: result.items, more: result.has_more };
  }, (item) => `${item.title} · v${item.version}`, "Выберите план", (plan) => suggestEnd(plan));
  const getInstructor = bindPicker(form.querySelector('[data-picker="instructor_id"]'), ctx, async (offset) => {
    const items = await ctx.request(path + "/instructors", { query: { offset, limit: pageSize + 1 } });
    return { items: items.slice(0, pageSize), more: items.length > pageSize };
  }, (item) => item.full_name, "Выберите преподавателя");
  function suggestEnd(plan) {
    if (plan && form.elements.starts_at.value && !form.elements.ends_at.value) {
      form.elements.ends_at.value = plusMinutes(form.elements.starts_at.value, plan.target_minutes);
    }
  }
  form.elements.starts_at.onchange = () => suggestEnd(getPlan());
  let id = crypto.randomUUID();
  let previous = "";
  bindForm(form, async (values) => {
    const plan = getPlan();
    if (!values.class_id || !plan) throw fieldProblem("class_id", "Выберите сохранённый план.");
    if (!values.instructor_id || !getInstructor()) throw fieldProblem("instructor_id", "Выберите преподавателя.");
    if (values.starts_at >= values.ends_at) throw fieldProblem("ends_at", "Окончание должно быть позже начала.");
    const body = {
      ...values, room: values.room.trim(), class_version: plan.version, capacity: Number(values.capacity),
      occurrences: Number(values.occurrences), timezone, waitlist_enabled: Boolean(values.waitlist_enabled),
    };
    const fingerprint = JSON.stringify(body);
    if (previous && previous !== fingerprint) id = crypto.randomUUID();
    previous = fingerprint;
    const saved = await ctx.request(path, { method: "POST", body: { ...body, id } });
    if (!ctx.signal.aborted) ctx.go(ctx.link(`${path}/${saved.id}`), { replace: true });
  }, { signal: ctx.signal });
}

function renderRoster(panel, endpoint, schedule, ctx, refresh, setMessage) {
  const admin = adminRoles.has(ctx.studio.role);
  const started = Date.parse(schedule.starts_at) <= Date.now();
  const canBook = admin && !schedule.cancelled_at && !started;
  panel.innerHTML = `<section class="panel detail-body stack schedule-stack"><h2>Участники</h2>
    ${canBook ? `<form class="stack schedule-stack" data-book-form>${picker("student_id", "Ученик")}
      ${formMessages}<div><button class="button primary" type="submit">Записать</button></div></form>` : ""}
    <div data-roster>${loading}</div></section>`;
  const list = panel.querySelector("[data-roster]");
  const form = panel.querySelector("[data-book-form]");
  if (form) {
    const getStudent = bindPicker(form.querySelector("[data-picker]"), ctx, async (offset) => {
      const items = await ctx.request("/students", { query: { offset, limit: pageSize + 1, is_active: true } });
      return { items: items.slice(0, pageSize), more: items.length > pageSize };
    }, (item) => item.full_name, "Выберите ученика");
    bindForm(form, async () => {
      const student = getStudent();
      if (!student) throw fieldProblem("student_id", "Выберите ученика.");
      const result = await ctx.request(`${endpoint}/book`, { method: "POST", body: { student_id: student.id } });
      if (ctx.signal.aborted) return;
      const note = result.status === "waitlisted" ? `Добавлен в лист ожидания, позиция ${result.position}.` : "Запись подтверждена.";
      await refresh(note);
    }, { signal: ctx.signal });
  }
  async function load(offset = 0) {
    list.innerHTML = loading;
    try {
      const { items, has_more } = await ctx.request(`${endpoint}/bookings`, { query: { offset, limit: pageSize } });
      if (ctx.signal.aborted) return;
      list.innerHTML = items.length ? `<ul class="schedule-roster">${items.map((entry) => `<li data-booking="${esc(entry.id)}">
        <div><strong>${esc(entry.student_name)}</strong><small>${labels[entry.status]}${entry.position ? ` · ${entry.position}` : ""}
        ${entry.confirmed_at ? " · участие подтверждено" : ""}</small></div>
        ${canBook && entry.status !== "cancelled" ? '<button type="button" class="button text-button" data-cancel-booking>Отменить запись</button>' : ""}
        ${started && !schedule.cancelled_at && entry.status === "confirmed" ?
          field(`attendance-${entry.id}`, "Посещение", { value: entry.attendance || "", options: attendance }) : ""}
        ${admin && (entry.status === "confirmed" || entry.payment) ? paymentForm(entry, true) : ""}
      </li>`).join("")}</ul>` : stateCard("Список участников пока пуст");
      if (offset || has_more) {
        list.insertAdjacentHTML("beforeend", controls("Страницы списка участников"));
        bindPager(list, offset, has_more, load);
      }
      if (admin) bindPaymentForms(list, ctx, true, refresh);
      for (const entry of items) {
        const row = list.querySelector(`[data-booking="${entry.id}"]`);
        const button = row.querySelector("[data-cancel-booking]");
        if (button) button.onclick = async () => {
          if (!window.confirm(`Отменить запись ученика «${entry.student_name}»?`)) return;
          button.disabled = true;
          try {
            await ctx.request(`/bookings/${entry.id}/cancel`, { method: "POST" });
            if (!ctx.signal.aborted) await refresh("Запись отменена.");
          } catch (error) {
            if (!ctx.signal.aborted) setMessage(error.message);
            button.disabled = false;
          }
        };
        const select = row.querySelector("select");
        if (select) select.onchange = async () => {
          select.disabled = true;
          try {
            const updated = await ctx.request(`/attendance/${entry.id}`, {
              method: "POST", body: { attendance: select.value || null },
            });
            if (!ctx.signal.aborted) {
              entry.attendance = updated.attendance;
              setMessage("Посещение сохранено.");
            }
          } catch (error) {
            if (!ctx.signal.aborted) {
              select.value = entry.attendance || "";
              setMessage(error.message);
            }
          } finally {
            select.disabled = false;
          }
        };
      }
    } catch (error) {
      if (!ctx.signal.aborted) list.innerHTML = loadError(error);
    }
  }
  void load();
}

async function showDetail(target, ctx, id) {
  target.innerHTML = `${heading("Занятие")}<div class="stack schedule-stack">
    <p role="status" data-schedule-message hidden></p><div data-schedule>${loading}</div><div data-roster-panel></div><div data-group-panel></div></div>`;
  const details = target.querySelector("[data-schedule]");
  const roster = target.querySelector("[data-roster-panel]");
  const groupPanel = target.querySelector("[data-group-panel]");
  const message = target.querySelector("[data-schedule-message]");
  const endpoint = `${path}/${id}`;
  const admin = adminRoles.has(ctx.studio.role);
  function setMessage(note) {
    message.textContent = note;
    message.hidden = !note;
  }
  async function refresh(note = "") {
    try {
      const schedule = await ctx.request(endpoint);
      if (ctx.signal.aborted) return;
      setMessage(note);
      const catalog = new Map(schedule.exercises.map((item) => [item.id, item]));
      const canCancel = admin && !schedule.cancelled_at && Date.parse(schedule.starts_at) > Date.now();
      details.innerHTML = `<section class="panel detail-body stack schedule-stack">
        ${backLink(ctx.link(path), "К расписанию")}
        <h2>${esc(schedule.title)}</h2>
        <p>${showTime(schedule.starts_at, schedule.timezone, true)} — ${showTime(schedule.ends_at, schedule.timezone, true)}
        · ${esc(schedule.timezone)}</p>
        <p>${esc(schedule.instructor_name)} · зал ${esc(schedule.room)}</p>
        ${schedule.cancelled_at ? '<p class="notice">Занятие отменено.</p>' : `<p>Записаны ${schedule.confirmed} из ${schedule.capacity}${schedule.waitlist_enabled ? ` · в ожидании ${schedule.waitlisted}` : ""}</p>`}
        <details><summary>План · версия ${schedule.class_version}</summary><ol class="assigned-blocks">
        ${schedule.plan.blocks.map((block) => `<li>${esc(catalog.get(block.exercise_id)?.title)} · ${block.minutes} мин
          ${block.note ? `<p>${esc(block.note)}</p>` : ""}</li>`).join("")}</ol></details>
        ${canCancel ? `<div class="button-row"><button type="button" class="button text-button" data-cancel-schedule>Отменить занятие</button>
          ${schedule.series_id ? '<button type="button" class="button text-button" data-cancel-series>Отменить это и следующие занятия серии</button>' : ""}</div>` : ""}
      </section>`;
      for (const button of details.querySelectorAll("[data-cancel-schedule], [data-cancel-series]")) {
        const series = button.hasAttribute("data-cancel-series");
        button.onclick = async () => {
          if (!window.confirm(series ? "Отменить это и следующие занятия серии вместе с записями?" : "Отменить занятие и все записи на него?")) return;
          button.disabled = true;
          try {
            await ctx.request(`${endpoint}/cancel`, { method: "POST", query: { future_series: series } });
            if (!ctx.signal.aborted) await refresh(series ? "Будущие занятия серии отменены." : "Занятие отменено.");
          } catch (error) {
            if (!ctx.signal.aborted) setMessage(error.message);
            button.disabled = false;
          }
        };
      }
      if (admin || schedule.instructor_id === ctx.user.id) renderRoster(roster, endpoint, schedule, ctx, refresh, setMessage);
      if ((admin || schedule.instructor_id === ctx.user.id) && !schedule.cancelled_at) {
        groupPanel.innerHTML = '<section class="panel detail-body stack schedule-stack"><h2>План и адаптация нагрузки</h2><div data-group></div></section>';
        groupWorkspace(groupPanel.querySelector("[data-group]"), ctx, id);
      } else groupPanel.innerHTML = "";
    } catch (error) {
      if (!ctx.signal.aborted) details.innerHTML = loadError(error, backLink(ctx.link(path), "К расписанию"));
    }
  }
  await refresh();
}

export async function showSchedule(target, route, ctx) {
  if (route.view === "list") return showCalendar(target, ctx);
  if (route.id) return showDetail(target, ctx, route.id);
  target.innerHTML = `${heading("Новое занятие")}<section class="panel" data-create-schedule>${loading}</section>`;
  const panel = target.querySelector("[data-create-schedule]");
  if (!adminRoles.has(ctx.studio.role)) {
    panel.innerHTML = stateCard("Нужны права администратора", "", backLink(ctx.link(path), "К расписанию"));
    return;
  }
  try {
    const calendar = await ctx.request(path, { query: { days: 1, limit: 1 } });
    if (!ctx.signal.aborted) createForm(target, ctx, calendar.timezone);
  } catch (error) {
    if (!ctx.signal.aborted) panel.innerHTML = loadError(error, backLink(ctx.link(path), "К расписанию"));
  }
}
