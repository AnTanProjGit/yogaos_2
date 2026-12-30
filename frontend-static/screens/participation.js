import { bindForm, date, esc, field, fieldProblem, formMessages, loading, loadError, stateCard } from "../ui.js";

const money = new Intl.NumberFormat("ru-RU", { style: "currency", currency: "RUB" });

export function paymentForm(booking, staff = false) {
  const payment = booking.payment;
  const title = payment ? `${payment.status === "paid" ? "Оплата подтверждена" : "Оплата на сверке"} · ${money.format(payment.amount_minor / 100)}`
    : "Оплата ещё не отмечена";
  if ((!staff && payment?.status === "paid") || (booking.status !== "confirmed" && !payment)) return `<p>${esc(title)}</p>`;
  const id = `payment-${booking.id}`;
  return `<details class="booking-payment"><summary>${esc(title)}</summary>
    <form class="stack schedule-stack" data-payment="${esc(booking.id)}">
      ${field(id, "Уплачено, ₽", { type: "number", value: payment ? payment.amount_minor / 100 : "", attrs: "required min=0.01 max=1000000 step=0.01" })}
      ${formMessages}<div><button type="submit" class="button secondary">${staff ? "Подтвердить оплату" : "Сообщить об оплате"}</button></div>
    </form></details>`;
}

export function bindPaymentForms(container, ctx, staff, saved) {
  for (const form of container.querySelectorAll("form[data-payment]")) {
    const id = form.dataset.payment;
    bindForm(form, async (values) => {
      const amount_minor = Math.round(Number(values[`payment-${id}`]) * 100);
      if (amount_minor < 1 || amount_minor > 100_000_000) {
        throw fieldProblem(`payment-${id}`, "Укажите сумму от 0,01 до 1 000 000 ₽.");
      }
      const path = staff ? `/bookings/${id}/payment` : `/student/bookings/${id}/payment`;
      await ctx.request(path, { method: "PUT", body: { amount_minor } });
      if (!ctx.signal.aborted) await saved(staff ? "Оплата подтверждена." : "Оплата отмечена и ожидает сверки.");
    }, { signal: ctx.signal });
  }
}

function bookingSummary(booking) {
  const label = booking.status === "waitlisted" ? "Лист ожидания" :
    booking.confirmed_at ? "Участие подтверждено" : "Запись подтверждена студией";
  return `<strong>${esc(booking.title)}</strong><small>${esc(date(booking.starts_at, {
    dateStyle: "long", timeStyle: "short", timeZone: booking.timezone,
  }))} · ${esc(booking.room)}</small><span class="pill neutral">${label}</span>`;
}

export async function showParticipation(panel, ctx) {
  const status = panel.querySelector("[data-portal-status]");
  const content = panel.querySelector("[data-upcoming]");
  async function load(note = "") {
    try {
      const { bookings, recent } = await ctx.request("/student/portal");
      if (ctx.signal.aborted) return;
      const nearest = bookings.find((item) => item.status === "confirmed");
      const soon = bookings.filter((item) => item.status === "confirmed" && Date.parse(item.starts_at) - Date.now() <= 86_400_000);
      status.textContent = note;
      status.hidden = !note;
      content.innerHTML = `${soon.length ? `<p class="notice">Ближайшие 24 часа · ${soon.map((item) =>
        `${esc(item.title)} — ${esc(date(item.starts_at, { timeStyle: "short", timeZone: item.timezone }))}`).join(" · ")}</p>` : ""}
        ${bookings.length ? `<ul class="schedule-roster learner-bookings">${bookings.map((item) => `<li><div>
          ${bookingSummary(item)}
          ${item.id === nearest?.id && !item.confirmed_at ?
            `<div><button class="button secondary" type="button" data-confirm="${esc(item.id)}">Подтвердить участие</button></div>` : ""}
          ${item.status === "confirmed" ? paymentForm(item) : ""}</div></li>`).join("")}</ul>`
          : stateCard("На ближайшую неделю записей нет")}
        ${recent.length ? `<details><summary>Оплата недавних занятий</summary>
          <ul class="schedule-roster learner-bookings">${recent.map((item) => `<li><div>
          ${bookingSummary(item)}${paymentForm(item)}</div></li>`).join("")}</ul></details>` : ""}`;
      const confirm = content.querySelector("[data-confirm]");
      if (confirm) confirm.onclick = async () => {
        confirm.disabled = true;
        try {
          await ctx.request(`/student/bookings/${confirm.dataset.confirm}/confirm`, { method: "POST" });
          if (!ctx.signal.aborted) await load("Участие подтверждено.");
        } catch (error) {
          if (!ctx.signal.aborted) {
            status.textContent = error.message;
            status.hidden = false;
            confirm.disabled = false;
          }
        }
      };
      bindPaymentForms(content, ctx, false, load);
    } catch (error) {
      if (!ctx.signal.aborted) content.innerHTML = loadError(error);
    }
  }
  content.innerHTML = loading;
  await load();
}
