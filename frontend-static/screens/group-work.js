import { date, esc, loading, loadError, stateCard } from "../ui.js";

const levels = { low: "низкая", moderate: "средняя", high: "высокая" };

function sequence(blocks) {
  return `<ol class="assigned-blocks">${blocks.map((block) =>
    `<li>${esc(block.title)} · ${block.minutes} мин · ${esc(levels[block.intensity])} интенсивность</li>`).join("")}</ol>`;
}

export function groupWorkspace(panel, ctx, id) {
  const url = id ? `/staff/groups/${id}` : "/staff/groups/next";
  panel.innerHTML = `<div class="stack schedule-stack">
    <div><button type="button" class="button secondary" data-load-group>Проверить группу</button></div>
    <p data-group-status role="status" hidden></p><div data-group-content></div></div>`;
  const status = panel.querySelector("[data-group-status]");
  const content = panel.querySelector("[data-group-content]");
  const button = panel.querySelector("[data-load-group]");
  function report(message) {
    status.textContent = message;
    status.hidden = !message;
  }
  async function load(note = "") {
    button.disabled = true;
    content.innerHTML = loading;
    report(note);
    try {
      const group = await ctx.request(url);
      if (ctx.signal.aborted) return;
      const path = `/staff/groups/${group.schedule_id}`;
      content.innerHTML = `<div class="stack schedule-stack">
        <h3>${esc(group.title)}</h3>
        <p>${esc(date(group.starts_at, { dateStyle: "long", timeStyle: "short", timeZone: group.timezone }))}
          · ${esc(group.room)} · записано ${group.members.length}</p>
        <details><summary>План группы</summary>${sequence(group.blocks)}</details>
        <div><button type="button" class="button secondary" data-group-draft>Составить AI-черновик</button></div>
        <div data-group-proposal aria-live="polite"></div>
        ${group.members.length ? `<ul class="practice-results">${group.members.map((member) => `<li>
          <strong>${esc(member.code)}</strong>
          <span class="pill ${member.needs_review ? "warning" : "neutral"}">
            ${member.applied ? "Адаптация сохранена" : member.needs_review ? "Особые условия" : "Конфликтов не найдено"}</span>
          ${member.warnings.map((warning) => `<p>${esc(warning)}</p>`).join("")}
          ${member.proposed ? `<details><summary>Предлагаемая нагрузка</summary>${sequence(member.proposed)}</details>
          ${member.applied ? "" : `<button type="button" class="button secondary" data-adapt="${esc(member.booking_id)}">Сохранить адаптацию</button>`}` : ""}</li>`).join("")}</ul>`
          : stateCard("В группе пока нет подтверждённых записей")}
      </div>`;
      for (const apply of content.querySelectorAll("[data-adapt]")) apply.onclick = async () => {
        apply.disabled = true;
        try {
          await ctx.request(`${path}/adaptations/${apply.dataset.adapt}`, { method: "PUT" });
          if (!ctx.signal.aborted) await load("Адаптация сохранена в записи ученика.");
        } catch (error) {
          if (!ctx.signal.aborted) {
            report(error.message);
            apply.disabled = false;
          }
        }
      };
      const draft = content.querySelector("[data-group-draft]");
      const proposal = content.querySelector("[data-group-proposal]");
      draft.onclick = async () => {
        draft.disabled = true;
        proposal.innerHTML = loading;
        try {
          const blocks = await ctx.request(`${path}/draft`, { method: "POST" });
          if (!ctx.signal.aborted) proposal.innerHTML = `<h3>Черновик для группы</h3>${sequence(blocks)}
            <p>Проверьте последовательность перед переносом в план занятия.</p>`;
        } catch (error) {
          if (!ctx.signal.aborted) proposal.textContent = error.message;
        } finally {
          draft.disabled = false;
        }
      };
    } catch (error) {
      if (!ctx.signal.aborted) content.innerHTML = loadError(error);
    } finally {
      button.disabled = false;
    }
  }
  button.onclick = () => void load();
}
