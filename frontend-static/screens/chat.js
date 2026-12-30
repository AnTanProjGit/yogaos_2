import { bindForm, esc, field, fieldProblem, formMessages, heading, loading, loadError, stateCard } from "../ui.js";
import { adminRoles } from "../session.js";
import { groupWorkspace } from "./group-work.js";
import { showMaxLink } from "./max-link.js";
import { showParticipation } from "./participation.js";

function showTranscript(panel, turns) {
  panel.innerHTML = turns.map(({ question, answer, model, quotes = [] }) => `
    <article class="chat-message"><p class="eyebrow">Вы</p><p>${esc(question)}</p></article>
    <article class="chat-message chat-reply"><p class="eyebrow">${esc(model || "Помощник")}</p><p>${esc(answer)}</p>
      ${quotes.map((quote) => `<details><summary>${esc(quote.title)}</summary><blockquote>${esc(quote.text)}</blockquote></details>`).join("")}</article>
  `).join("");
}

export async function showChat(target, ctx, student) {
  const subtitle = student ? "Занятия йогой, практика и философия по материалам студии." : "";
  target.innerHTML = `${heading(student ? "Помощник по йоге" : "AI-чат", subtitle)}<div class="stack schedule-stack">
    <section class="panel detail-body stack schedule-stack" data-chat>${loading}</section>
    ${student ? `<section class="panel detail-body stack schedule-stack" data-portal><h2>Мои занятия на неделю</h2>
      <p class="notice" role="status" data-portal-status hidden></p><div data-upcoming>${loading}</div></section>`
      : '<section class="panel detail-body stack schedule-stack"><h2>Работа с группой</h2><div data-chat-group></div></section>'}
    <section class="panel detail-body stack schedule-stack"><h2>MAX</h2><div class="stack schedule-stack" data-max-link></div></section></div>`;
  const panel = target.querySelector("[data-chat]");
  if (student) void showParticipation(target.querySelector("[data-portal]"), ctx);
  else groupWorkspace(target.querySelector("[data-chat-group]"), ctx);
  void showMaxLink(target.querySelector("[data-max-link]"), ctx);
  let options;
  try {
    if (!student) options = await ctx.request("/staff/chat/options");
    if (ctx.signal.aborted) return;
  } catch (error) {
    if (!ctx.signal.aborted) panel.innerHTML = loadError(error);
    return;
  }
  if (!student && (!options.enabled || !options.available || !options.models.length)) {
    const settings = adminRoles.has(ctx.studio.role) ?
      `<a class="button secondary" href="#${ctx.link("/settings")}">Настройки</a>` : "";
    panel.innerHTML = stateCard("Модель недоступна", "Включите Ollama и выберите установленную модель в настройках студии.", settings);
    return;
  }

  const memory = ctx.memory.chat;
  panel.innerHTML = `<div class="chat-transcript" data-transcript aria-live="polite"></div>
    <form class="stack schedule-stack">
      ${student ? "" : `<div class="settings-grid">
      ${field("model", "Модель", {
        value: memory.model || options.default_model, options: options.models.map((model) => [model, model]),
      })}
      ${field("agent", "Агент", { value: memory.agent || "general", options: Object.entries(options.agents) })}
      </div>`}
      ${field("question", "Сообщение", { type: "textarea", attrs: 'required minlength=2 maxlength=2000 rows=3' })}
      ${formMessages}<div class="button-row"><button type="submit" class="button primary">Отправить</button>
      <button type="button" class="button text-button" data-reset-chat>Новый диалог</button></div>
    </form>`;
  const form = panel.querySelector("form");
  const transcript = panel.querySelector("[data-transcript]");
  const reset = panel.querySelector("[data-reset-chat]");
  showTranscript(transcript, memory.turns);
  let conversation = 0;
  reset.onclick = () => {
    conversation += 1;
    memory.turns = [];
    form.elements.question.value = "";
    form.querySelector(".form-message").hidden = true;
    showTranscript(transcript, memory.turns);
    form.elements.question.focus();
  };
  bindForm(form, async (values) => {
    const question = values.question.trim();
    if (question.length < 2) throw fieldProblem("question", "Введите не менее двух символов.");
    const request = conversation;
    const body = student ? { question, previous_questions: memory.turns.slice(-3).map((turn) => turn.question) } : {
      question, model: values.model, agent: values.agent,
      history: memory.turns.slice(-4).flatMap((turn) => [
        { role: "user", content: turn.question },
        { role: "assistant", content: turn.answer.length >= 2 ? turn.answer.slice(0, 2000) : "…" + turn.answer },
      ]),
    };
    try {
      const answer = await ctx.request(student ? "/student/chat" : "/staff/chat", { method: "POST", body });
      if (ctx.signal.aborted || conversation !== request) return;
      memory.turns.push({ question, ...answer });
      memory.turns = memory.turns.slice(-30);
      if (!student) {
        memory.agent = values.agent;
        memory.model = values.model;
      }
      if (form.elements.question.value === values.question) form.elements.question.value = "";
      showTranscript(transcript, memory.turns);
      transcript.lastElementChild?.scrollIntoView({ block: "nearest" });
      form.elements.question.focus({ preventScroll: true });
    } catch (error) {
      if (conversation === request) throw error;
    }
  }, { signal: ctx.signal });
}
