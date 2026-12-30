import { bindForm, brand, esc, field, fieldProblem, formMessages, icon, initials, ornament } from "../ui.js";
import { roles } from "../session.js";

function intro() {
  return `<section class="auth-intro">${brand}${ornament}
    <div class="auth-intro-copy">
      <p class="eyebrow">Рабочее пространство студии</p>
      <p class="auth-display">Пространство<br>для вашей <em>практики.</em></p>
      <p class="auth-caption">Ученики и методические материалы студии в одном кабинете.</p>
    </div>
  </section>`;
}

export function showLogin(root, { mode = "login", email = "", notice = "", signal, authenticate, switchMode }) {
  const signup = mode === "register";
  root.innerHTML = `<main class="auth-layout">${intro()}<section class="auth-main">
    <div class="auth-panel">
      <div class="auth-tabs" aria-label="Доступ к кабинету">
        <button type="button" data-mode="login" aria-pressed="${!signup}">Вход</button>
        <button type="button" data-mode="register" aria-pressed="${signup}">Регистрация</button>
      </div>
      <header class="auth-heading"><h1>${signup ? "Создайте аккаунт" : "Войти в YogaOS"}</h1>
        <p>${signup ? "Зарегистрируйтесь, чтобы открыть кабинет студии." : "Введите email и пароль своего аккаунта."}</p></header>
      ${notice ? `<p class="notice" role="status">${esc(notice)}</p>` : ""}
      <form class="stack">
        ${signup ? field("full_name", "Имя и фамилия", { attrs: 'required minlength="2" maxlength="200" autocomplete="name" placeholder="Анна Петрова"' }) : ""}
        ${field("email", "Электронная почта", { value: email, type: "email", attrs: 'required autocomplete="email" placeholder="name@example.com"' })}
        ${field("password", "Пароль", {
          type: "password",
          attrs: signup ? 'required minlength="8" maxlength="128" autocomplete="new-password" placeholder="От 8 символов"' :
            'required autocomplete="current-password"',
        })}
        ${formMessages}
        <button type="submit" class="button primary wide">${signup ? "Создать аккаунт" : "Войти в кабинет"}</button>
      </form>
    </div>
  </section></main>`;

  root.querySelectorAll("[data-mode]").forEach((button) => {
    button.onclick = () => {
      if (button.dataset.mode !== mode) switchMode(button.dataset.mode, root.querySelector("#field-email").value);
    };
  });

  bindForm(root.querySelector("form"), async (values) => {
    values.email = values.email.trim();
    if (signup) {
      values.full_name = values.full_name.trim();
      if (values.full_name.length < 2) throw fieldProblem("full_name", "Введите не менее 2 символов.");
    }
    try {
      await authenticate(mode, values);
    } catch (error) {
      if (signup && error.status === 409) {
        switchMode("login", values.email, "Аккаунт с таким email уже существует. Войдите с вашим паролем.");
        return;
      }
      throw error;
    }
  }, { signal });
}

export function showStudioEntry(root, { memberships, creating, select, create, accept, check, setCreating, logout, signal }) {
  root.innerHTML = `<main class="auth-layout">${intro()}<section class="auth-main">
    <div class="auth-panel">
      <button type="button" class="text-button exit-auth" data-logout>${icon("logout", 17)} Выйти</button>
      <header class="auth-heading"><h1>${creating ? "Создайте студию" : "Выберите студию"}</h1>
        <p>${creating ? "Укажите название студии и её короткий адрес." : "Выберите рабочее пространство, которое хотите открыть."}</p></header>
      ${creating ? `<form class="stack" data-create-form>
        ${field("name", "Название студии", { attrs: 'required minlength="2" maxlength="200" placeholder="Например, Тихий сад"' })}
        ${field("slug", "Короткий адрес", { attrs: 'required minlength="2" maxlength="100" pattern="[a-z0-9]+(?:-[a-z0-9]+)*" autocomplete="off" placeholder="tihiy-sad"' })}
        <p class="field-help">Строчные латинские буквы и цифры. Слова можно разделить дефисом.</p>
        ${formMessages}<div class="button-row"><button type="submit" class="button primary">Создать студию</button>
        ${memberships.length ? '<button type="button" class="button secondary" data-create>Назад</button>' : ""}</div>
      </form>` : `<div class="studio-options">${memberships.map((studio) => `<button type="button" data-studio="${esc(studio.organization_id)}">
        <span class="avatar">${initials(studio.name)}</span><span><strong>${esc(studio.name)}</strong>
        <small>${esc(roles[studio.role])}</small></span>${icon("chevron", 17)}</button>`).join("")}</div>
        <button type="button" class="button secondary" data-create>${icon("plus", 17)} Создать студию</button>`}
      <form class="stack invite-form" data-accept-form>
        ${field("code", "Код приглашения", { attrs: 'required minlength=43 maxlength=43 autocomplete="off"' })}
        ${formMessages}<div><button type="submit" class="button secondary">Принять приглашение</button></div>
      </form>
    </div>
  </section></main>`;

  root.querySelector("[data-logout]").onclick = logout;
  root.querySelector("[data-create]")?.addEventListener("click", () => setCreating(!creating));
  root.querySelectorAll("[data-studio]").forEach((button) => {
    button.onclick = () => select(button.dataset.studio);
  });
  bindForm(root.querySelector("[data-accept-form]"), ({ code }) => accept({ code: code.trim() }), { signal });
  const form = root.querySelector("[data-create-form]");
  if (form) bindForm(form, async (values) => {
    values.name = values.name.trim();
    if (values.name.length < 2) throw fieldProblem("name", "Введите не менее 2 символов.");
    await create(values);
  }, {
    signal,
    onError: (error) => error.status === 409 ? fieldProblem("slug", "Этот адрес занят. Укажите другой.") : error,
    verify: check,
  });
}
