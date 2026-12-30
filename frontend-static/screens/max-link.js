import { date, esc, loading, loadError } from "../ui.js";

export async function showMaxLink(panel, ctx) {
  panel.innerHTML = loading;
  try {
    const state = await ctx.request("/max/account");
    if (ctx.signal.aborted) return;
    panel.innerHTML = `
      <p>${state.linked ? "Аккаунт MAX привязан к этой студии." :
        state.enabled ? "Привяжите личный чат MAX одноразовым кодом." : "Подключение MAX ожидает настройки бота."}</p>
      <div class="button-row">${state.bot_url ? `<a class="button secondary" href="${esc(state.bot_url)}" target="_blank" rel="noopener">Открыть бота в MAX</a>` : ""}
        ${state.enabled ? '<button class="button secondary" type="button" data-max-code>Получить код</button>' : ""}
        ${state.linked ? '<button class="button text-button" type="button" data-max-unlink>Отвязать</button>' : ""}</div>
      <p role="status" data-max-message></p><label class="field" data-max-command hidden>
      <span>Отправьте эту команду в личном чате с ботом</span><input readonly></label>`;
    const message = panel.querySelector("[data-max-message]");
    const request = panel.querySelector("[data-max-code]");
    if (request) request.onclick = async () => {
      request.disabled = true;
      try {
        const { code, expires_at } = await ctx.request("/max/account/code", { method: "POST" });
        if (ctx.signal.aborted) return;
        const label = panel.querySelector("[data-max-command]");
        label.hidden = false;
        label.querySelector("input").value = `/link ${code}`;
        label.querySelector("input").select();
        message.textContent = `Код действует до ${date(expires_at, { timeStyle: "short" })}.`;
      } catch (error) {
        if (!ctx.signal.aborted) message.textContent = error.message;
      } finally {
        request.disabled = false;
      }
    };
    const unlink = panel.querySelector("[data-max-unlink]");
    if (unlink) unlink.onclick = async () => {
      unlink.disabled = true;
      try {
        await ctx.request("/max/account", { method: "DELETE" });
        if (!ctx.signal.aborted) await showMaxLink(panel, ctx);
      } catch (error) {
        if (!ctx.signal.aborted) message.textContent = error.message;
        unlink.disabled = false;
      }
    };
  } catch (error) {
    if (!ctx.signal.aborted) panel.innerHTML = loadError(error);
  }
}
