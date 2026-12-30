import { backLink, bindForm, date, esc, field, fieldProblem, formMessages, heading, icon, loading, loadError, stateCard } from "../ui.js";
import { adminRoles } from "../session.js";

const sourcesPath = "/knowledge/sources";
export const sourcePath = (id) => `/library/${encodeURIComponent(id)}`;
const chunksPath = (id) => `${sourcesPath}/${encodeURIComponent(id)}/chunks`;
const allowedFiles = ".txt,.md,.csv,.json,.pdf,.docx,.png,.jpg,.jpeg,.gif,.webp,.mp4,.m4v,.mov,.webm";
const maxFileBytes = 32 * 1024 * 1024;
const sourceTypes = {
  markdown: "Markdown", text: "Текст", pdf: "PDF", docx: "DOCX", image: "Изображение", video: "Видео",
};

function sourceStatus(source) {
  const statuses = {
    indexed: ["positive", "В поиске"],
    needs_context: ["neutral", "Нужен текст"],
    failed: ["warning", "Ошибка обработки"],
  };
  const [color, title] = statuses[source.status] || ["neutral", "Черновик"];
  return `<span class="pill ${color}">${title}</span>`;
}

function entryMode(file) {
  return `<nav class="material-mode" aria-label="Способ добавления">
    <a class="button secondary" href="#/library/new?kind=file" ${file ? 'aria-current="page"' : ""}>Из файла</a>
    <a class="button secondary" href="#/library/new" ${!file ? 'aria-current="page"' : ""}>Ввести текст</a>
  </nav>`;
}

function newFile(target, ctx) {
  target.innerHTML = `${heading("Новый материал", "Загрузите документ, изображение или видео.")}
    <section class="panel detail-body compact-panel">${backLink("/library", "К библиотеке")}
    ${entryMode(true)}
    <form class="stack" enctype="multipart/form-data">
      ${field("file", "Файл", { type: "file", attrs: `required accept="${allowedFiles}"` })}
      <p class="field-help">TXT, Markdown, CSV, JSON, PDF, DOCX, PNG, JPEG, GIF, WebP, MP4, M4V, MOV и WebM. До 32 МБ.</p>
      ${field("title", "Название", { attrs: 'maxlength="300" placeholder="По умолчанию используется имя файла"' })}
      ${field("context", "Описание или расшифровка", { type: "textarea", attrs: 'maxlength="100000" rows="5"' })}
      <p class="field-help">Текст документов извлекается автоматически. Для изображения или видео укажите описание, расшифровку или таймкоды, по которым материал можно найти.</p>
      ${formMessages}<div class="button-row"><button type="submit" class="button primary">Загрузить файл</button>
      <a class="button secondary" href="#/library">Отмена</a></div>
    </form></section>`;

  let previousIds;
  bindForm(target.querySelector("form"), async ({ title, file, context }) => {
    if (!file?.size) throw fieldProblem("file", "Выберите непустой файл.");
    if (file.size > maxFileBytes) throw fieldProblem("file", "Размер файла превышает 32 МБ.");
    previousIds = undefined;
    const prior = await ctx.request(sourcesPath);
    previousIds = new Set(prior.map((item) => item.id));
    const body = new FormData();
    body.set("file", file);
    if (title.trim()) body.set("title", title.trim());
    if (context.trim()) body.set("context", context.trim());
    const saved = await ctx.request(sourcesPath + "/upload", { method: "POST", body });
    if (!ctx.signal.aborted) ctx.go(ctx.link(sourcePath(saved.id)), { replace: true });
  }, {
    signal: ctx.signal,
    verify: async ({ file, title }) => {
      const current = await ctx.request(sourcesPath);
      const candidate = current.find((source) => previousIds && !previousIds.has(source.id) &&
        source.file?.filename === file.name && source.file.size_bytes === file.size &&
        (!title.trim() || source.title === title.trim()));
      if (candidate && !ctx.signal.aborted) ctx.go(ctx.link(sourcePath(candidate.id)), { replace: true });
      return Boolean(candidate);
    },
  });
}

function newSource(target, ctx) {
  target.innerHTML = `${heading("Новый материал", "Добавьте текст или конспект в формате Markdown.")}
    <section class="panel detail-body compact-panel">${backLink("/library", "К библиотеке")}
    ${entryMode(false)}
    <form class="stack">
      ${field("title", "Название", { attrs: 'required minlength="2" maxlength="300" placeholder="Например, Основы дыхания"' })}
      ${field("source_type", "Формат", { value: "markdown", options: [["markdown", "Markdown"], ["text", "Обычный текст"]] })}
      ${field("content", "Текст материала", { type: "textarea", attrs: 'required maxlength="2000000" rows="11"' })}
      ${formMessages}<div class="button-row"><button type="submit" class="button primary">Сохранить материал</button>
      <a class="button secondary" href="#/library">Отмена</a></div>
    </form></section>`;
  let previousIds;
  bindForm(target.querySelector("form"), async (values) => {
    values.title = values.title.trim();
    if (values.title.length < 2) throw fieldProblem("title", "Введите не менее 2 символов.");
    if (!values.content.trim()) throw fieldProblem("content", "Введите текст материала.");
    previousIds = undefined;
    const prior = await ctx.request(sourcesPath);
    previousIds = new Set(prior.map((item) => item.id));
    const saved = await ctx.request(sourcesPath, { method: "POST", body: values });
    if (!ctx.signal.aborted) ctx.go(ctx.link(sourcePath(saved.id)), { replace: true });
  }, {
    signal: ctx.signal,
    verify: async (values) => {
      const current = await ctx.request(sourcesPath);
      const candidate = current.find((source) => previousIds && !previousIds.has(source.id) &&
        source.title === values.title.trim() && source.source_type === values.source_type);
      if (candidate && !ctx.signal.aborted) ctx.go(ctx.link(sourcePath(candidate.id)), { replace: true });
      return Boolean(candidate);
    },
  });
}

function readableSize(bytes) {
  const megabytes = bytes >= 1024 * 1024;
  const value = bytes / (megabytes ? 1024 * 1024 : 1024);
  return `${new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 1 }).format(value)} ${megabytes ? "МБ" : "КБ"}`;
}

function showFile(target, source, ctx) {
  const { file } = source;
  const previewable = source.source_type === "image" || source.source_type === "video";
  target.innerHTML = `<section class="file-panel" aria-label="Исходный файл">
    <div class="file-details"><span class="tile-icon sand">${icon("file")}</span>
      <div><strong>${esc(file.filename)}</strong><small>${sourceTypes[source.source_type]} · ${readableSize(file.size_bytes)}</small></div>
    </div>
    <div class="button-row">
      ${previewable ? '<button type="button" class="button secondary" data-preview>Открыть предпросмотр</button>' : ""}
      <button type="button" class="button secondary" data-download>Скачать оригинал</button>
    </div>
    <p class="form-message" role="alert" hidden></p>
    <div class="media-preview"></div>
  </section>`;
  let url;
  const message = target.querySelector(".form-message");
  const buttons = [...target.querySelectorAll("button")];
  ctx.signal.addEventListener("abort", () => { if (url) URL.revokeObjectURL(url); }, { once: true });

  for (const button of buttons) {
    button.onclick = async () => {
      message.hidden = true;
      buttons.forEach((item) => { item.disabled = true; });
      const label = button.textContent;
      button.textContent = "Загружаем…";
      try {
        if (!url) {
          const blob = await ctx.request(`${sourcesPath}/${source.id}/file`, { output: "blob" });
          if (ctx.signal.aborted) return;
          url = URL.createObjectURL(blob);
        }
        if (button.hasAttribute("data-preview")) {
          const element = document.createElement(source.source_type === "image" ? "img" : "video");
          if (element instanceof HTMLImageElement) element.alt = source.title;
          else {
            element.controls = true;
            element.playsInline = true;
          }
          element.onerror = () => {
            message.textContent = "Этот файл нельзя воспроизвести в браузере. Оригинал можно скачать.";
            message.hidden = false;
          };
          element.src = url;
          target.querySelector(".media-preview").replaceChildren(element);
        } else {
          const link = document.createElement("a");
          link.href = url;
          link.download = file.filename;
          link.click();
        }
      } catch (error) {
        if (!ctx.signal.aborted) {
          message.textContent = error.message;
          message.hidden = false;
        }
      } finally {
        if (!ctx.signal.aborted) {
          button.textContent = label;
          buttons.forEach((item) => { item.disabled = false; });
        }
      }
    };
  }
}

function chunksView(target, route, chunks, link, status) {
  const hasCitation = chunks.some((chunk) => chunk.id === route.chunk);
  target.innerHTML = `${route.chunk && !hasCitation ?
    '<p class="notice" role="status">Фрагмент недоступен. Возможно, источник переиндексирован. Ниже показана актуальная версия.</p>' : ""}
    ${chunks.length ? `<ol class="chunks">${chunks.map((chunk) => {
      const selected = chunk.id === route.chunk;
      return `<li ${selected ? 'class="selected" id="cited-chunk" tabindex="-1"' : ""}>
        <a class="chunk-link" href="#${link(sourcePath(route.id) + "/chunks/" + encodeURIComponent(chunk.id))}">Фрагмент ${chunk.chunk_index + 1}
        ${selected ? '<span class="pill positive">Цитата</span>' : icon("diagonal", 16)}</a>
        <p>${esc(chunk.content)}</p></li>`;
    }).join("")}</ol>` : stateCard("Фрагментов пока нет", status === "draft" ?
      "Запустите индексирование, чтобы использовать этот материал в поиске." :
      "Добавьте описание или расшифровку, чтобы материал появился в поиске.")}`;
  const cited = target.querySelector("#cited-chunk");
  if (cited) {
    cited.focus({ preventScroll: true });
    cited.scrollIntoView({ block: "nearest" });
  }
}

async function sourceDetail(target, route, ctx) {
  target.innerHTML = `${heading("Материал", "", '<a class="button secondary" href="#/ai">' + icon("spark", 18) + ' Задать вопрос</a>')}
    <section class="panel detail-body source-detail">${backLink("/library", "К библиотеке")}
      <div id="source-header">${loading}</div><div id="source-publication"></div><div id="source-file"></div>
      <div id="source-context"></div><div id="source-chunks"></div>
    </section>`;
  const header = target.querySelector("#source-header");
  const content = target.querySelector("#source-chunks");
  try {
    const url = `${sourcesPath}/${route.id}`;
    const [source, chunks] = await Promise.all([ctx.request(url), ctx.request(chunksPath(route.id))]);
    if (ctx.signal.aborted) return;
    header.innerHTML = `<div class="source-heading"><div><h2>${esc(source.title)}</h2>
      <p class="muted">${sourceTypes[source.source_type] || "Материал"} ·
      ${source.indexed_at ? "Индексирован " + esc(date(source.indexed_at)) : "Добавлен " + esc(date(source.created_at))}</p>
      ${sourceStatus(source)}</div>
      ${source.status === "draft" || source.status === "failed" ? `<form class="index-form">${formMessages}
        <button type="submit" class="button primary">Индексировать</button></form>` : ""}</div>
      ${source.processing_error ? `<p class="notice" role="status">${esc(source.processing_error)}</p>` : ""}`;
    if (adminRoles.has(ctx.studio.role) && source.status === "indexed") {
      const publication = target.querySelector("#source-publication");
      publication.innerHTML = `<details class="context-panel"><summary>${source.student_visible ? "Доступен ученикам" : "Доступ для учеников"}</summary>
        <form class="stack"><p class="notice">Открывайте только учебные материалы о йоге и её философии, проверенные на персональные данные.</p>
        ${formMessages}<div><button class="button secondary" type="submit">
        ${source.student_visible ? "Снять публикацию для учеников" : "Открыть ученикам"}</button></div></form></details>`;
      bindForm(publication.querySelector("form"), async () => {
        await ctx.request(url + "/student-publication", {
          method: "PUT", body: { visible: !source.student_visible, indexed_at: source.indexed_at },
        });
        if (!ctx.signal.aborted) ctx.render();
      }, { signal: ctx.signal });
    }
    if (source.file) {
      showFile(target.querySelector("#source-file"), source, ctx);
      const contextPanel = target.querySelector("#source-context");
      contextPanel.innerHTML = `<details class="context-panel" ${source.status === "needs_context" ? "open" : ""}>
        <summary>Описание или расшифровка</summary><form class="stack">
          ${field("context", "Текст для поиска", { value: source.context, type: "textarea", attrs: 'rows="5" maxlength="100000"' })}
          ${formMessages}<button type="submit" class="button secondary">Сохранить описание</button>
        </form></details>`;
      bindForm(contextPanel.querySelector("form"), async ({ context }) => {
        await ctx.request(url + "/context", { method: "PATCH", body: { context: context.trim() || null } });
        if (!ctx.signal.aborted) ctx.render();
      }, {
        signal: ctx.signal,
        verify: async ({ context }) => {
          const current = await ctx.request(url);
          if ((current.context || "") !== context.trim()) return false;
          if (!ctx.signal.aborted) ctx.render();
          return true;
        },
      });
    }
    chunksView(content, route, chunks, ctx.link, source.status);
    const form = header.querySelector("form");
    if (form) bindForm(form, async () => {
      await ctx.request(`${sourcesPath}/${route.id}/index`, { method: "POST" });
      if (!ctx.signal.aborted) ctx.render();
    }, {
      signal: ctx.signal,
      verify: async () => {
        const updated = await ctx.request(url);
        if (updated?.status !== "indexed") return false;
        if (!ctx.signal.aborted) ctx.render();
        return true;
      },
    });
  } catch (error) {
    if (!ctx.signal.aborted) header.innerHTML = loadError(error, backLink("/library", "К библиотеке"));
  }
}

export async function showLibrary(target, route, ctx) {
  if (route.view === "new") return route.file ? newFile(target, ctx) : newSource(target, ctx);
  if (route.view === "source") return sourceDetail(target, route, ctx);
  target.innerHTML = `${heading("Библиотека", "Методические материалы и конспекты вашей студии.",
    '<a class="button primary" href="#/library/new?kind=file">' + icon("plus", 18) + ' Добавить материал</a>')}
    <section class="panel">
      <div class="panel-heading"><h2>Материалы</h2><a class="text-link" href="#/ai">${icon("spark", 17)} Задать вопрос</a></div>
      <div id="sources">${loading}</div>
    </section>`;
  const container = target.querySelector("#sources");
  try {
    const sources = await ctx.request(sourcesPath);
    if (ctx.signal.aborted) return;
    container.innerHTML = sources.length ? `<ul class="latest-list">${sources.map((source) =>
      `<li><a href="#${ctx.link(sourcePath(source.id))}"><span class="tile-icon sand">${icon("file")}</span>
      <span class="row-copy"><strong>${esc(source.title)}</strong><small>${sourceTypes[source.source_type] || "Материал"} · ${esc(date(source.created_at))}</small></span>
      ${sourceStatus(source)}${icon("chevron", 16)}</a></li>`).join("")}</ul>` :
      stateCard("Библиотека пока пуста", "Добавьте первый конспект, чтобы находить в нём ответы.",
        '<a class="button secondary" href="#/library/new?kind=file">Добавить материал</a>', "book");
  } catch (error) {
    if (!ctx.signal.aborted) container.innerHTML = loadError(error);
  }
}
