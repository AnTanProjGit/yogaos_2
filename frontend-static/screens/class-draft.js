import { bindForm, esc, field, formMessages } from "../ui.js";

const levels = [["beginner", "Начальный"], ["intermediate", "Средний"], ["advanced", "Продвинутый"]];

export const draftDialog = `<dialog aria-labelledby="class-draft-title" data-draft-dialog>
  <form class="stack"><h2 id="class-draft-title">AI-черновик</h2>
    <p>Методист предложит порядок упражнений из атласа по цели и длительности занятия.</p>
    ${field("level", "Уровень группы", { options: levels })}
    ${formMessages}<div data-draft-preview aria-live="polite"></div>
    <div class="button-row">
      <button type="button" class="button secondary" data-close-draft>Закрыть</button>
      <button type="submit" class="button secondary">Составить черновик</button>
      <button type="button" class="button primary" data-apply-draft hidden>Использовать блоки</button>
    </div>
  </form></dialog>`;

export function bindDraft(target, editor, catalog, ctx, plan, applyBlocks) {
  const dialog = target.querySelector("[data-draft-dialog]");
  const opener = editor.querySelector("[data-open-draft]");
  const preview = dialog.querySelector("[data-draft-preview]");
  const apply = dialog.querySelector("[data-apply-draft]");
  const form = dialog.querySelector("form");
  let proposal = null;
  let activeRequest = 0;

  function clearDraft() {
    activeRequest += 1;
    proposal = null;
    apply.hidden = true;
    preview.textContent = "";
    form.querySelector(".form-message").hidden = true;
  }
  opener.onclick = () => {
    if (!editor.elements.title.reportValidity() || !editor.elements.target_minutes.reportValidity()) return;
    clearDraft();
    dialog.showModal();
  };
  dialog.querySelector("[data-close-draft]").onclick = () => dialog.close();
  dialog.addEventListener("close", () => {
    clearDraft();
    opener.focus();
  });
  form.elements.level.onchange = clearDraft;

  bindForm(form, async ({ level }) => {
    clearDraft();
    const request = activeRequest;
    const current = plan();
    try {
      const { blocks } = await ctx.request(current ? `/classes/${current.id}/generate-draft` : "/classes/generate-draft", {
        method: "POST",
        body: {
          title: editor.elements.title.value.trim(),
          objective: editor.elements.objective.value.trim(),
          target_minutes: Number(editor.elements.target_minutes.value),
          level,
        },
      });
      if (ctx.signal.aborted || request !== activeRequest) return;
      if (blocks.some((block) => !catalog.has(block.exercise_id))) {
        throw new Error("Атлас изменился. Обновите редактор, чтобы получить актуальные упражнения.");
      }
      proposal = blocks;
      preview.innerHTML = `<ol class="assigned-blocks">${blocks.map((block) =>
        `<li>${esc(catalog.get(block.exercise_id).title)} · ${block.minutes} мин</li>`).join("")}</ol>
        <p>Использование черновика заменит блоки в редакторе. Проверьте последовательность перед сохранением.</p>`;
      apply.hidden = false;
    } catch (error) {
      if (request === activeRequest) throw error;
    }
  }, { signal: ctx.signal });
  apply.onclick = () => {
    if (!proposal) return;
    applyBlocks(proposal);
    dialog.close();
  };
}

export async function downloadClass(ctx, path, filename, query) {
  const file = await ctx.request(path, { output: "blob", query });
  if (ctx.signal.aborted) return;
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
