import { bindForm, date, field, formMessages } from "../ui.js";

export function invitationForm(student) {
  return `<form class="stack schedule-stack" data-invitation>
    ${field("email", "Email аккаунта", { type: "email", value: student?.email || "", attrs: "required maxlength=320" })}
    ${student ? "" : field("role", "Роль", { value: "teacher", options: [["teacher", "Преподаватель"], ["admin", "Администратор"]] })}
    ${formMessages}<div><button class="button secondary" type="submit">Создать приглашение</button></div>
    <div class="stack schedule-stack" data-invite-result hidden>
      <label class="field"><span>Одноразовый код</span><input readonly data-invite-code></label>
      <div><button class="button text-button" type="button" data-copy-invite>Скопировать код</button></div>
      <p role="status"></p>
    </div>
  </form>`;
}

export function bindInvitation(form, ctx, student) {
  const result = form.querySelector("[data-invite-result]");
  const code = result.querySelector("[data-invite-code]");
  const status = result.querySelector("[role=status]");
  const copy = result.querySelector("[data-copy-invite]");
  copy.onclick = async () => {
    try {
      await navigator.clipboard.writeText(code.value);
      status.textContent = "Код скопирован.";
    } catch {
      code.select();
      status.textContent = "Скопируйте выделенный код.";
    }
  };
  bindForm(form, async ({ email, role }) => {
    result.hidden = true;
    code.value = "";
    const body = student ? { email, role: "student", student_id: student.id } : { email, role };
    const invite = await ctx.request("/studio/invitations", { method: "POST", body });
    if (ctx.signal.aborted) return;
    code.value = invite.code;
    status.textContent = `Код действует до ${date(invite.expires_at, { dateStyle: "long", timeStyle: "short" })}. Передайте его владельцу указанного email.`;
    result.hidden = false;
  }, { signal: ctx.signal });
}
