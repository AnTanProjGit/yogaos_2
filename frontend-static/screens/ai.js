import { backLink, bindForm, date, esc, field, fieldProblem, formMessages, heading, icon, loading, loadError, stateCard } from "../ui.js";
import { bindVoiceQuestion } from "../voice.js";
import { sourcePath } from "./library.js";

const historyPath = "/ai/history";
const requestsPath = "/ai/requests";
const dateTime = { dateStyle: "medium", timeStyle: "short" };

function showAnswer(target, entry, link) {
  if (!entry) {
    target.innerHTML = stateCard("Задайте вопрос", "Совпадения из проиндексированных материалов появятся здесь.", "", "spark");
    return;
  }
  const { question, result } = entry;
  const generationNote = {
    limit: "Месячный лимит генерации исчерпан. Показаны фрагменты материалов.",
    unavailable: "Модель сейчас недоступна. Показаны фрагменты материалов.",
  }[result.generation_status];
  target.innerHTML = `<div class="answer-content"><p class="eyebrow">Ваш вопрос</p><p class="asked-question">${esc(question)}</p>
    ${result.grounded ? `<h2>${result.generation_status === "generated" ? "Ответ по материалам" : "Фрагменты из базы знаний"}</h2>
    ${generationNote ? `<p class="notice">${generationNote}</p>` : ""}
    <p class="answer-text">${esc(result.answer)}</p>
    <h3>Источники</h3><ul class="citation-list">${result.citations.map((citation) =>
    `<li><a href="#${link(sourcePath(citation.source_id) + "/chunks/" + encodeURIComponent(citation.chunk_id))}">
      ${icon("file", 18)} <span>${esc(citation.title)} <small>Фрагмент ${citation.chunk_index + 1}${citation.indexed_at && entry.created_at ?
        ` · Индексация ${esc(date(citation.indexed_at, dateTime))}` : ""}</small></span> ${icon("diagonal", 16)}</a></li>`).join("")}</ul>` :
    stateCard("Недостаточно материалов", result.answer, '<a class="button secondary" href="#/library">Открыть библиотеку</a>', "book")}
    </div>`;
}

function showQuestion(target, ctx) {
  const memory = ctx.memory.ai;
  target.innerHTML = `${heading("Репетитор", "Поиск по проиндексированным материалам вашей студии.",
    `<div class="button-row"><a class="button secondary" href="#${ctx.link(historyPath)}">История вопросов</a>
    <a class="button secondary" href="#/library">${icon("book", 18)} Библиотека</a></div>`)}
    <div class="ai-workspace"><section class="panel detail-body"><h2>Вопрос по материалам</h2>
    <form class="stack">${field("question", "Ваш вопрос", { value: memory.question, type: "textarea",
      attrs: 'required minlength="2" maxlength="2000" rows="5" placeholder="Например, что такое диафрагмальное дыхание?"' })}
    ${formMessages}<div class="button-row">
      <button type="submit" class="button primary">Найти в материалах</button>
      <button type="button" class="button secondary voice-button" aria-pressed="false" aria-describedby="voice-status">${icon("mic", 18)} Голосом</button>
    </div><p id="voice-status" class="voice-status" role="status"></p></form>
    </section><section class="panel answer-panel" id="answer" aria-live="polite" aria-label="Результат поиска"></section></div>`;
  const answer = target.querySelector("#answer");
  showAnswer(answer, memory.entry, ctx.link);
  const input = target.querySelector("#field-question");
  input.oninput = () => { memory.question = input.value; };
  bindVoiceQuestion(target.querySelector(".voice-button"), target.querySelector("#voice-status"), ctx, (text) => {
    input.value = text.slice(0, input.maxLength);
    memory.question = input.value;
    input.focus();
  });
  bindForm(target.querySelector("form"), async ({ question }) => {
    question = question.trim();
    if (question.length < 2) throw fieldProblem("question", "Введите не менее 2 символов.");
    answer.innerHTML = loading;
    try {
      const result = await ctx.request("/ai/ask", {
        method: "POST", body: { question, organization_id: ctx.studio.organization_id }, scoped: false,
      });
      if (ctx.signal.aborted) return;
      memory.entry = { question, result };
      showAnswer(answer, memory.entry, ctx.link);
    } catch (error) {
      if (!ctx.signal.aborted) showAnswer(answer, memory.entry, ctx.link);
      throw error;
    }
  }, { signal: ctx.signal });
}

async function showHistory(target, ctx) {
  const ask = '<a class="button secondary" href="#/ai">Задать вопрос</a>';
  target.innerHTML = `${heading("История вопросов", "", ask)}
    <section class="panel" aria-label="Сохранённые вопросы">
      <div id="history-state">${loading}</div><ul class="latest-list ai-history"></ul>
      <div class="pagination" data-more hidden><button type="button" class="button secondary">Показать ещё</button></div>
      <p class="pagination" role="status" hidden></p>
    </section>`;
  const state = target.querySelector("#history-state");
  const list = target.querySelector("ul");
  const more = target.querySelector("[data-more]");
  const button = more.querySelector("button");
  const status = target.querySelector("p[role=status]");
  let before = null;

  async function loadPage() {
    button.disabled = true;
    if (before) {
      status.hidden = false;
      status.textContent = "Загружаем вопросы…";
    }
    try {
      const page = await ctx.request(requestsPath, { query: before ? { before } : {} });
      if (ctx.signal.aborted) return;
      const previousCount = list.children.length;
      state.innerHTML = !previousCount && !page.items.length ?
        stateCard("Вопросов пока нет", "Здесь будут вопросы, которые вы отправите в Репетиторе.", "", "spark") : "";
      list.insertAdjacentHTML("beforeend", page.items.map((entry) =>
        `<li><a href="#${ctx.link(`${historyPath}/${encodeURIComponent(entry.id)}`)}">
        <span class="row-copy"><strong>${esc(entry.question)}</strong><small>${esc(date(entry.created_at, dateTime))}</small></span>
        ${icon("chevron", 16)}</a></li>`).join(""));
      if (before) list.children[previousCount]?.querySelector("a").focus();
      before = page.next_before;
      more.hidden = !before;
      status.hidden = true;
    } catch (error) {
      if (ctx.signal.aborted) return;
      if (before) status.textContent = error.message;
      else state.innerHTML = loadError(error);
    } finally {
      button.disabled = false;
    }
  }

  button.onclick = loadPage;
  await loadPage();
}

async function showSavedAnswer(target, id, ctx) {
  target.innerHTML = `${heading("Сохранённый вопрос", "", backLink(ctx.link(historyPath), "К истории вопросов"))}
    <section class="panel" id="answer" aria-live="polite">${loading}</section>`;
  const answer = target.querySelector("#answer");
  try {
    const entry = await ctx.request(`${requestsPath}/${encodeURIComponent(id)}`);
    if (ctx.signal.aborted) return;
    target.querySelector(".page-heading h1").insertAdjacentHTML("afterend", `<p>${esc(date(entry.created_at, dateTime))}</p>`);
    showAnswer(answer, entry, ctx.link);
  } catch (error) {
    if (!ctx.signal.aborted) answer.innerHTML = loadError(error);
  }
}

export function showAi(target, route, ctx) {
  if (route.id) return showSavedAnswer(target, route.id, ctx);
  if (route.view === "history") return showHistory(target, ctx);
  return showQuestion(target, ctx);
}
