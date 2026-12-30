import { createApi } from "./api.js";
import { currentRoute, go } from "./router.js";
import { adminRoles, createSession, roles, staffRoles } from "./session.js";
import { brand, esc, heading, icon, initials, loadError, stateCard } from "./ui.js";
import { showLogin, showStudioEntry } from "./screens/access.js";
import { showAi } from "./screens/ai.js";
import { showAtlas } from "./screens/atlas.js";
import { showClasses } from "./screens/classes.js";
import { showChat } from "./screens/chat.js";
import { showLibrary } from "./screens/library.js";
import { showSchedule } from "./screens/schedule.js";
import { showSettings } from "./screens/settings.js";
import { showStudents } from "./screens/students.js";
import { showStudio } from "./screens/studio.js";
import { showToday } from "./screens/today.js";

const root = document.querySelector("#app");
const session = createSession();
const api = createApi(() => clearContext("Сессия истекла. Войдите снова."));
const navigation = [
  ["today", "/", "home", "Сегодня"],
  ["students", "/students", "users", "Ученики"],
  ["classes", "/classes", "date", "Занятия"],
  ["schedule", "/schedules", "date", "Расписание"],
  ["library", "/library", "book", "Библиотека"],
  ["ai", "/ai", "spark", "Репетитор"],
  ["chat", "/chat", "spark", "AI-чат"],
  ["studio", "/studio", "studio", "Студия"],
  ["settings", "/settings", "settings", "Настройки"],
];

let screen = new AbortController();
let memory = newMemory();
let creating = false;
let choosing = false;
let checking = false;
let login = { mode: "login", email: "", notice: "" };

function newMemory() {
  return { students: { page: 0, query: "", status: "all" }, ai: { question: "", entry: null }, chat: { turns: [] } };
}

function clearContext(notice = "") {
  session.clear();
  memory = newMemory();
  creating = false;
  choosing = false;
  checking = false;
  login = { mode: "login", email: "", notice };
  render();
}

function logout() {
  api.logout();
  go("/", { replace: true });
  clearContext();
}

function openStudio(id) {
  const prior = session.studio?.organization_id;
  if (!session.select(id)) return;
  memory = newMemory();
  if (prior && prior !== id) go("/", { replace: true });
  creating = false;
  choosing = false;
  render(true);
}

function enterNewStudio(studio) {
  session.add(studio);
  memory = newMemory();
  creating = false;
  choosing = false;
  go("/", { replace: true });
  render(true);
}

function studioEntry(signal) {
  showStudioEntry(root, {
    memberships: session.memberships, creating: creating || !session.memberships.length,
    select: openStudio, logout, signal,
    setCreating: (value) => { creating = value; render(); },
    create: async (body) => {
      const studio = await api.request("/organizations", { method: "POST", body, signal });
      if (!signal.aborted) enterNewStudio(studio);
    },
    accept: async (body) => {
      const studio = await api.request("/studio/invitations/accept", { method: "POST", body, signal });
      if (signal.aborted) return;
      const memberships = await api.request("/me/organizations", { signal });
      if (signal.aborted) return;
      session.establish(session.user, memberships);
      go("/", { replace: true });
      openStudio(studio.organization_id);
    },
    check: async ({ slug }) => {
      const organizations = await api.request("/me/organizations", { signal });
      const studio = organizations.find((entry) => entry.slug === slug);
      if (studio && !signal.aborted) {
        session.establish(session.user, organizations);
        openStudio(studio.organization_id);
      }
      return Boolean(studio);
    },
  });
}

function studioMenu(studio) {
  return `<details class="studio-menu"><summary>
    <span class="studio-mark">${icon("studio", 18)}</span><span class="studio-name">
    <strong>${esc(studio.name)}</strong><small>${esc(roles[studio.role])}</small></span>${icon("down", 16)}</summary>
    <div class="studio-popover">
      ${session.memberships.map((entry) => `<button type="button" data-studio="${esc(entry.organization_id)}"
        ${entry.organization_id === studio.organization_id ? 'aria-current="true"' : ""}>
        <span>${esc(entry.name)}<small>${esc(roles[entry.role])}</small></span></button>`).join("")}
      <button type="button" data-new-studio>${icon("plus", 17)} Создать студию</button>
      <button type="button" data-join-studio>${icon("arrow", 17)} Принять приглашение</button>
    </div></details>`;
}

function renderShell(route, signal) {
  const studio = session.studio;
  const user = session.user;
  const staff = staffRoles.has(studio.role);
  root.innerHTML = `<a class="skip-link" href="#main-content">К содержимому</a>
    <div class="shell">
      <aside class="sidebar">
        <a class="brand-link" href="#/" aria-label="YogaOS — Сегодня">${brand}</a>
        ${studioMenu(studio)}
        ${staff ? `<nav class="navigation" aria-label="Разделы кабинета">
          ${navigation.filter(([section]) => !["settings", "studio"].includes(section) || adminRoles.has(studio.role))
            .map(([section, path, symbol, label]) => `<a href="#${path}"
            ${route.section === section || (section === "classes" && route.section === "atlas") ? 'aria-current="page"' : ""}>${icon(symbol, 20)}<span>${label}</span></a>`).join("")}
        </nav>` : ""}
        <div class="sidebar-footer">
          <div class="account"><span class="avatar">${initials(user.full_name)}</span>
            <span class="account-copy"><strong>${esc(user.full_name)}</strong><small>${esc(user.email)}</small></span>
          </div>
          <button type="button" class="logout-button" data-logout aria-label="Выйти из кабинета" title="Выйти из кабинета">${icon("logout", 19)}</button>
        </div>
      </aside>
      <main class="main" id="main-content" tabindex="-1"><div class="content" id="content"></div></main>
    </div>`;

  root.querySelector(".skip-link").onclick = (event) => {
    event.preventDefault();
    root.querySelector("main").focus();
  };
  root.querySelector("[data-logout]").onclick = logout;
  const menu = root.querySelector(".studio-menu");
  root.addEventListener("click", (event) => {
    if (!menu.contains(event.target)) menu.open = false;
  }, { signal });
  menu.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && menu.open) {
      menu.open = false;
      menu.querySelector("summary").focus();
    }
  }, { signal });
  root.querySelectorAll("[data-studio]").forEach((button) => {
    button.onclick = () => {
      if (studio.organization_id === button.dataset.studio) {
        menu.open = false;
        menu.querySelector("summary").focus();
      } else openStudio(button.dataset.studio);
    };
  });
  root.querySelector("[data-new-studio]").onclick = () => {
    choosing = true;
    creating = true;
    render();
  };
  root.querySelector("[data-join-studio]").onclick = () => {
    choosing = true;
    creating = false;
    render();
    root.querySelector("#field-code")?.focus();
  };

  const target = root.querySelector("#content");
  target.onclick = (event) => {
    if (event.target.closest("[data-retry]")) render(true);
  };
  return target;
}

function render(moveFocus = false) {
  screen.abort();
  screen = new AbortController();
  const { signal } = screen;

  if (checking) {
    root.innerHTML = `<main class="boot"><div role="status"><span class="spinner"></span>Проверяем сессию…</div>
      <button type="button" class="text-button" data-logout>Выйти</button></main>`;
    root.querySelector("[data-logout]").onclick = logout;
    return;
  }

  if (!api.signedIn) {
    showLogin(root, {
      ...login, signal,
      authenticate: async (mode, body) => {
        await api.authenticate(mode, body, signal);
        if (!signal.aborted) void restore();
      },
      switchMode: (mode, email, notice = "") => {
        login = { mode, email, notice };
        render();
        root.querySelector("#field-email")?.focus();
      },
    });
    return;
  }
  if (!session.user) return;
  const route = currentRoute();
  const allowedStudio = session.memberships.some((entry) => entry.organization_id === route.studio);
  if (!choosing && allowedStudio && session.studio?.organization_id !== route.studio) {
    session.select(route.studio);
    memory = newMemory();
  }
  if (!session.studio || choosing) {
    studioEntry(signal);
    return;
  }
  const target = renderShell(route, signal);
  const studio = session.studio;
  const ctx = {
    user: session.user, studio, memory, signal,
    link: (path) => `${path}?studio=${encodeURIComponent(studio.organization_id)}`,
    go(path, options) {
      if (signal.aborted) return;
      go(path, options);
      if (options?.replace) render(true);
    },
    render: () => { if (!signal.aborted) render(true); },
    request(path, { query = {}, scoped = true, ...options } = {}) {
      const params = new URLSearchParams(query);
      if (scoped) params.set("organization_id", studio.organization_id);
      const url = params.size ? `${path}?${params}` : path;
      return api.request(url, { ...options, signal });
    },
  };

  if (route.studio && !allowedStudio) {
    target.innerHTML = `${heading("Запись недоступна")}
      <section class="panel">${stateCard("Проверьте доступ к студии", "", '<a class="button secondary" href="#/">На главную</a>')}</section>`;
  } else if (!staffRoles.has(studio.role)) {
    if (["today", "chat"].includes(route.section)) void showChat(target, ctx, true);
    else target.innerHTML = `${heading("Доступ ограничен")}<section class="panel">
      ${stateCard("Откройте кабинет ученика", "", '<a class="button secondary" href="#/chat">Помощник по йоге</a>')}</section>`;
  } else {
    switch (route.section) {
      case "today": void showToday(target, ctx); break;
      case "students": void showStudents(target, route, ctx); break;
      case "library": void showLibrary(target, route, ctx); break;
      case "ai": void showAi(target, route, ctx); break;
      case "chat": void showChat(target, ctx, false); break;
      case "studio": void showStudio(target, ctx); break;
      case "settings": void showSettings(target, ctx); break;
      case "atlas": void showAtlas(target, route, ctx); break;
      case "classes": void showClasses(target, route, ctx); break;
      case "schedule": void showSchedule(target, route, ctx); break;
      default:
        target.innerHTML = `${heading("Страница не найдена")}
          <section class="panel">${stateCard("Проверьте адрес", "", '<a class="button secondary" href="#/">На главную</a>')}</section>`;
    }
  }
  if (moveFocus) {
    window.scrollTo(0, 0);
    const title = target.querySelector("h1");
    title?.setAttribute("tabindex", "-1");
    title?.focus({ preventScroll: true });
  }
}

async function restore() {
  if (!api.signedIn) {
    render();
    return;
  }
  checking = true;
  render();
  const { signal } = screen;
  try {
    const [user, memberships] = await Promise.all([
      api.request("/me", { signal }),
      api.request("/me/organizations", { signal }),
    ]);
    if (signal.aborted) return;
    session.establish(user, memberships);
    checking = false;
    render();
  } catch (error) {
    if (signal.aborted) return;
    checking = false;
    root.innerHTML = `<main class="boot">${loadError(error)}<button type="button" class="text-button" data-logout>Выйти</button></main>`;
    root.querySelector("[data-retry]")?.addEventListener("click", restore);
    root.querySelector("[data-logout]").onclick = logout;
  }
}

window.addEventListener("hashchange", () => {
  if (!checking && session.user) render(true);
});
window.addEventListener("pagehide", (event) => {
  if (event.persisted) {
    screen.abort();
    session.clear();
    memory = newMemory();
    root.textContent = "";
  }
});
window.addEventListener("pageshow", (event) => {
  if (event.persisted) void restore();
});
void restore();
