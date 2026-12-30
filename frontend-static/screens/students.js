import {
  backLink, bindForm, date, esc, field, fieldProblem, formMessages, heading, icon, initials, loading, loadError, stateCard,
} from "../ui.js";
import { showHealth } from "./health.js";
import { showClassAssignments } from "./classes.js";
import { bindInvitation, invitationForm } from "./invitation.js";
import { studentPath, studentStatus } from "./today.js";
import { adminRoles } from "../session.js";

const pageSize = 12;
const studentFields = ["full_name", "email", "phone", "notes"];

function listRows(students, selected, link) {
  return `<ul class="student-list">${students.map((student) => `<li>
    <a href="#${link(studentPath(student))}" ${student.id === selected ? 'aria-current="page"' : ""}>
      <span class="avatar">${initials(student.full_name)}</span>
      <span class="row-copy"><strong>${esc(student.full_name)}</strong><small>${esc(student.email || student.phone || "Контакты не указаны")}</small></span>
      ${studentStatus(student)}</a></li>`).join("")}</ul>`;
}

async function showRegistry(target, route, ctx) {
  const { students: filters } = ctx.memory;
  let page;
  async function getPage() {
    return ctx.request("/students", { query: { limit: pageSize + 1, offset: filters.page * pageSize } });
  }
  try {
    page = await getPage();
    if (ctx.signal.aborted) return;
    if (!page.length && filters.page > 0) {
      filters.page -= 1;
      page = await getPage();
    }
  } catch (error) {
    if (!ctx.signal.aborted) target.innerHTML = loadError(error);
    return;
  }
  if (ctx.signal.aborted) return;

  if (!page.length) {
    const action = adminRoles.has(ctx.studio.role) ?
      '<a class="button secondary" href="#/students/new">Добавить ученика</a>' : "";
    target.innerHTML = stateCard("Пока нет учеников", "", action, "users");
    return;
  }
  target.innerHTML = `<div class="registry-tools">
    <div class="registry-fields">
      <label class="sr-only" for="student-search">Поиск на странице</label>
      <div class="search">${icon("search", 18)}<input type="search" id="student-search" value="${esc(filters.query)}"
        placeholder="${adminRoles.has(ctx.studio.role) ? "Имя, email или телефон" : "Код ученика"}" aria-describedby="search-scope"></div>
      <label class="sr-only" for="student-status">Статус на странице</label>
      <select id="student-status">
        <option value="all" ${filters.status === "all" ? "selected" : ""}>Все статусы</option>
        <option value="active" ${filters.status === "active" ? "selected" : ""}>Активные</option>
        <option value="archived" ${filters.status === "archived" ? "selected" : ""}>В архиве</option>
      </select>
    </div>
    <p class="field-help" id="search-scope">Поиск и фильтр в пределах этой страницы</p>
  </div>
  <div id="registry-rows" aria-live="polite"></div>
  <nav class="pagination" aria-label="Страницы реестра">
    <button class="button secondary" type="button" data-page="-1" ${filters.page === 0 ? "disabled" : ""} aria-label="Предыдущая страница">${icon("left", 16)}</button>
    <span>Страница ${filters.page + 1}</span>
    <button class="button secondary" type="button" data-page="1" ${page.length <= pageSize ? "disabled" : ""} aria-label="Следующая страница">${icon("arrow", 16)}</button>
  </nav>`;

  const students = page.slice(0, pageSize);
  const rows = target.querySelector("#registry-rows");
  function filterRows() {
    const query = filters.query.trim().toLocaleLowerCase("ru");
    const digits = query.replace(/\D/g, "");
    const filtered = students.filter((student) => {
      const match = [student.full_name, student.email, student.phone].some((value) =>
        value?.toLocaleLowerCase("ru").includes(query)) ||
        (digits.length >= 3 && /^[+\d()\s-]+$/.test(query) && student.phone?.replace(/\D/g, "").includes(digits));
      return match && (filters.status === "all" || student.is_active === (filters.status === "active"));
    });
    rows.innerHTML = filtered.length ? listRows(filtered, route.id, ctx.link) :
      stateCard("На этой странице совпадений нет", "Измените запрос, фильтр или номер страницы.", "", "search");
  }
  filterRows();
  target.querySelector("#student-search").oninput = (event) => {
    filters.query = event.target.value;
    filterRows();
  };
  target.querySelector("#student-status").onchange = (event) => {
    filters.status = event.target.value;
    filterRows();
  };
  target.querySelectorAll("[data-page]").forEach((button) => {
    button.onclick = () => {
      filters.page += Number(button.dataset.page);
      ctx.render();
    };
  });
}

function studentForm(target, ctx, student) {
  const editing = Boolean(student);
  const path = editing ? ctx.link(studentPath(student)) : "/students";
  const apiPath = editing ? `/students/${student.id}` : "/students";
  let payload;
  let previousIds;

  target.innerHTML = `<div class="detail-body">${backLink(path, editing ? "К карточке" : "К списку учеников")}
    <h2>${editing ? "Редактировать профиль" : "Новый ученик"}</h2>
    <form class="stack">
      ${field("full_name", "Имя и фамилия", { value: student?.full_name, attrs: 'required minlength="2" maxlength="200" autocomplete="off"' })}
      ${field("email", "Электронная почта", { value: student?.email, type: "email", attrs: 'autocomplete="off"' })}
      ${field("phone", "Телефон", { value: student?.phone, type: "tel", attrs: 'maxlength="50" autocomplete="off"' })}
      ${field("notes", "Общая заметка", { value: student?.notes, type: "textarea", attrs: 'rows="4"' })}
      <p class="field-help">Сведения о здоровье не вносятся в общую заметку.</p>
      ${formMessages}
      <div class="button-row"><button type="submit" class="button primary">Сохранить</button>
      <a class="button secondary" href="#${path}">Отмена</a></div>
    </form></div>`;

  function open(saved) {
    if (!editing) {
      Object.assign(ctx.memory.students, { page: 0, query: "", status: "all" });
    }
    ctx.go(ctx.link(studentPath(saved)), { replace: true });
  }
  bindForm(target.querySelector("form"), async (values) => {
    const fields = Object.fromEntries(studentFields.map((name) => {
      const input = values[name];
      const value = input === student?.[name] ? input :
        (name === "notes" && input.trim() ? input : input.trim());
      return [name, value || null];
    }));
    if ((fields.full_name?.trim().length || 0) < 2) throw fieldProblem("full_name", "Введите не менее 2 символов.");
    payload = editing ? Object.fromEntries(Object.entries(fields).filter(([name, value]) => value !== student[name])) : fields;
    if (editing && !Object.keys(payload).length) {
      open(student);
      return;
    }
    if (!editing) {
      previousIds = undefined;
      const prior = await ctx.request("/students", { query: { limit: 100 } });
      previousIds = new Set(prior.map((item) => item.id));
    }
    const saved = await ctx.request(apiPath, { method: editing ? "PATCH" : "POST", body: payload });
    if (!ctx.signal.aborted) open(saved);
  }, {
    signal: ctx.signal,
    verify: async () => {
      const candidates = editing ? [await ctx.request(apiPath)] :
        (await ctx.request("/students", { query: { limit: 100 } })).filter((item) => previousIds && !previousIds.has(item.id));
      const saved = candidates.find((candidate) => Object.entries(payload).every(([name, value]) =>
        name === "email" ? candidate.email?.toLowerCase() === value?.toLowerCase() : candidate[name] === value));
      if (saved && !ctx.signal.aborted) open(saved);
      return Boolean(saved);
    },
  });
}

function showProfile(target, student, ctx) {
  const path = studentPath(student);
  const archive = student.is_active;
  const admin = adminRoles.has(ctx.studio.role);
  const editable = admin && !student.anonymized_at;
  target.innerHTML = `<div class="detail-body">
    ${backLink("/students", "К списку учеников")}
    <div class="profile-heading"><span class="avatar avatar-large">${initials(student.full_name)}</span>
    <div><h2>${esc(student.full_name)}</h2>${studentStatus(student)}</div></div>
    <div class="record-tab">Профиль</div>
    <dl class="profile-fields">
      ${editable ? `<div><dt>Электронная почта</dt><dd>${esc(student.email || "Не указана")}</dd></div>` : ""}
      ${admin ? `<div><dt>Телефон</dt><dd>${esc(student.phone || "Не указан")}</dd></div>` : ""}
      <div><dt>Карточка создана</dt><dd>${esc(date(student.created_at))}</dd></div>
      ${editable ? `<div class="long-field"><dt>Общая заметка</dt><dd>${esc(student.notes || "Заметок пока нет")}</dd></div>
        <div><dt>Аккаунт ученика</dt><dd>${student.account_linked ? "Связан" : "Ожидает приглашения"}</dd></div>` : ""}
    </dl>
    <div class="button-row">${editable ? `<a class="button secondary" href="#${ctx.link(path + "/edit")}">${icon("edit", 17)} Редактировать</a>` : ""}
      ${!student.anonymized_at ? `<a class="button secondary" href="#${ctx.link(path + "/health")}">Здоровье и практика</a>` : ""}
      <a class="button secondary" href="#${ctx.link(path + "/assignments")}">Назначенные занятия</a>
      ${editable ? `<button class="button text-button" type="button" data-archive>${icon(archive ? "archive" : "rotate", 17)}
      ${archive ? "В архив" : "Восстановить"}</button>
      <button class="button text-button" type="button" data-anonymize>Обезличить данные</button>` : ""}</div>
    ${editable && archive && !student.account_linked ? `<details class="invite-form"><summary>Пригласить ученика</summary>${invitationForm(student)}</details>` : ""}
    ${editable ? `<dialog aria-labelledby="archive-title" data-archive-dialog><form class="stack">
      <h2 id="archive-title">${archive ? "Архивировать ученика?" : "Восстановить ученика?"}</h2>
      <p>${archive ? "Карточка сохранится в реестре со статусом «В архиве»." : "Карточка снова получит статус «Активен»."}</p>
      ${formMessages}<div class="button-row"><button type="button" class="button secondary" data-close autofocus>Отмена</button>
      <button type="submit" class="button primary">${archive ? "Архивировать" : "Восстановить"}</button></div>
    </form></dialog>
    <dialog aria-labelledby="anonymize-title" data-anonymize-dialog><form class="stack">
      <h2 id="anonymize-title">Обезличить карточку?</h2>
      <p>В CRM сохранятся ФИО и телефон. Email, заметки и сведения о здоровье будут удалены. Аккаунт, связь с MAX и будущие записи будут отозваны. Тренер продолжит видеть код ученика.</p>
      ${formMessages}<div class="button-row">
        <button type="button" class="button secondary" data-close autofocus>Назад</button>
        <button type="submit" class="button primary">Обезличить</button></div>
    </form></dialog>` : ""}
  </div>`;
  if (!editable) return;
  const invitation = target.querySelector("[data-invitation]");
  if (invitation) bindInvitation(invitation, ctx, student);
  const anonymize = target.querySelector("[data-anonymize-dialog]");
  const anonymizeOpener = target.querySelector("[data-anonymize]");
  anonymizeOpener.onclick = () => anonymize.showModal();
  anonymize.querySelector("[data-close]").onclick = () => anonymize.close();
  anonymize.onclose = () => anonymizeOpener.focus();
  bindForm(anonymize.querySelector("form"), async () => {
    await ctx.request(`/students/${student.id}/anonymize`, { method: "POST" });
    if (!ctx.signal.aborted) ctx.render();
  }, { signal: ctx.signal });
  const dialog = target.querySelector("[data-archive-dialog]");
  const opener = target.querySelector("[data-archive]");
  const close = target.querySelector("[data-close]");
  opener.onclick = () => dialog.showModal();
  close.onclick = () => dialog.close();
  dialog.addEventListener("close", () => opener.focus());
  bindForm(dialog.querySelector("form"), async () => {
    await ctx.request(`/students/${student.id}`, { method: "PATCH", body: { is_active: !archive } });
    if (!ctx.signal.aborted) {
      dialog.close();
      ctx.render();
    }
  }, {
    signal: ctx.signal,
    verify: async () => {
      const updated = await ctx.request(`/students/${student.id}`);
      if (updated.is_active === archive) return false;
      if (!ctx.signal.aborted) {
        dialog.close();
        ctx.render();
      }
      return true;
    },
  });
}

export async function showStudents(target, route, ctx) {
  const detail = route.view !== "list";
  const admin = adminRoles.has(ctx.studio.role);
  target.innerHTML = `${heading("Ученики", admin ? "Карточки, контакты и статусы учеников." : "",
    admin ? '<a class="button primary" href="#/students/new">' + icon("plus", 18) + ' Добавить ученика</a>' : "")}
    <div class="student-workspace ${detail ? "has-detail" : ""}">
      <section class="panel registry"><div class="panel-heading"><h2>Реестр учеников</h2></div>
        <div id="student-registry">${loading}</div></section>
      <section class="panel student-detail" aria-label="Карточка ученика"><div id="student-detail">
        ${detail ? loading : stateCard("Выберите ученика", "Профиль откроется здесь.", "", "users")}
      </div></section>
    </div>`;
  void showRegistry(target.querySelector("#student-registry"), route, ctx);
  const panel = target.querySelector("#student-detail");
  if (!admin && ["new", "edit"].includes(route.view)) {
    panel.innerHTML = stateCard("Нужны права администратора");
    return;
  }
  if (route.view === "new") studentForm(panel, ctx);
  if (!route.id) return;
  try {
    const student = await ctx.request(`/students/${route.id}`);
    if (ctx.signal.aborted) return;
    if (route.view === "edit" && !student.anonymized_at) studentForm(panel, ctx, student);
    else if (route.view === "health") await showHealth(panel, student, ctx);
    else if (route.view === "assignments") await showClassAssignments(panel, student, route, ctx);
    else showProfile(panel, student, ctx);
  } catch (error) {
    if (!ctx.signal.aborted) panel.innerHTML = loadError(error, backLink("/students", "К списку учеников"));
  }
}
