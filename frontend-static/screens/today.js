import { date, esc, heading, icon, initials, loading, loadError, ornament, stateCard } from "../ui.js";
import { adminRoles } from "../session.js";

export function studentStatus(student) {
  if (student.anonymized_at) return '<span class="pill neutral">Обезличен</span>';
  return `<span class="pill ${student.is_active ? "positive" : "neutral"}">${student.is_active ? "Активен" : "В архиве"}</span>`;
}

export const studentPath = (student) => `/students/${encodeURIComponent(student.id)}`;

function quickAction(path, symbol, title, caption, color) {
  return `<a class="quick-link" href="#${path}"><span class="tile-icon ${color}">${icon(symbol)}</span>
    <span><strong>${title}</strong><small>${caption}</small></span>${icon("diagonal", 16)}</a>`;
}

export async function showToday(target, ctx) {
  const firstName = ctx.user.full_name.trim().split(/\s+/)[0];
  target.innerHTML = `${heading("Сегодня", "Рабочий кабинет вашей студии.", `<span class="date-chip">${icon("date", 17)}
    ${esc(date(Date.now(), { weekday: "long", day: "numeric", month: "long" }))}</span>`)}
    <section class="hero">${ornament}
      <div class="hero-copy"><h2>Здравствуйте, ${esc(firstName)}!</h2>
      <p>Ведите карточки учеников и находите нужное в материалах своей студии.</p>
      <a class="button hero-button" href="#/ai">${icon("spark", 20)} Задать вопрос ${icon("arrow", 17)}</a></div>
    </section>
    <div class="dashboard-grid">
      <section class="panel dashboard-panel" aria-labelledby="latest-title">
        <div class="panel-heading"><h2 id="latest-title">Последние ученики</h2><a class="text-link" href="#/students">Все ученики ${icon("arrow", 16)}</a></div>
        <div id="latest-students">${loading}</div>
      </section>
      <section class="panel dashboard-panel" aria-labelledby="quick-title">
        <div class="panel-heading"><h2 id="quick-title">Быстрые действия</h2></div>
        <div class="quick-list">
          ${adminRoles.has(ctx.studio.role) ? quickAction("/students/new", "plus", "Добавить ученика", "Создать карточку", "sage") : ""}
          ${quickAction("/schedules", "date", "Открыть расписание", "Посмотреть занятия и записи", "sage")}
          ${quickAction("/library/new", "book", "Добавить материал", "Пополнить библиотеку", "sand")}
          ${adminRoles.has(ctx.studio.role) ? quickAction("/studio", "studio", "Открыть студию", "Посмотреть участников", "sage") : ""}
        </div>
      </section>
    </div>`;
  const list = target.querySelector("#latest-students");
  try {
    const students = await ctx.request("/students", { query: { limit: 5 } });
    if (ctx.signal.aborted) return;
    list.innerHTML = students.length ? `<ul class="latest-list">${students.map((student) =>
      `<li><a href="#${ctx.link(studentPath(student))}"><span class="avatar">${initials(student.full_name)}</span>
      <span class="row-copy"><strong>${esc(student.full_name)}</strong><small>${esc(student.email || student.phone || "Контакты не указаны")}</small></span>
      ${studentStatus(student)}${icon("chevron", 16)}</a></li>`).join("")}</ul>` :
      stateCard("Пока нет учеников", "Создайте первую карточку ученика.",
        '<a class="button secondary" href="#/students/new">Добавить ученика</a>', "users");
  } catch (error) {
    if (!ctx.signal.aborted) list.innerHTML = loadError(error);
  }
}
