import { roles } from "../session.js";
import { esc, heading, initials, loading, loadError, stateCard } from "../ui.js";
import { bindInvitation, invitationForm } from "./invitation.js";

export async function showStudio(target, ctx) {
  target.innerHTML = `${heading("Студия", ctx.studio.name)}
    <div class="stack schedule-stack"><section class="panel compact-panel"><div class="panel-heading"><h2>Участники студии</h2></div><div id="members">${loading}</div></section>
    ${ctx.studio.role === "owner" ? `<section class="panel detail-body stack schedule-stack"><h2>Пригласить сотрудника</h2>${invitationForm()}</section>` : ""}</div>`;
  const container = target.querySelector("#members");
  const form = target.querySelector("[data-invitation]");
  if (form) bindInvitation(form, ctx);
  try {
    const members = await ctx.request(`/organizations/${ctx.studio.organization_id}/members`, { scoped: false });
    if (ctx.signal.aborted) return;
    container.innerHTML = members.length ? `<ul class="latest-list">${members.map(({ user, role }) =>
      `<li><div class="member-row"><span class="avatar">${initials(user.full_name)}</span>
      <span class="row-copy"><strong>${esc(user.full_name)}</strong><small>${esc(user.email)}</small></span>
      <span class="pill neutral">${esc(roles[role])}</span></div></li>`).join("")}</ul>` :
      stateCard("Участников нет", "", "", "users");
  } catch (error) {
    if (!ctx.signal.aborted) container.innerHTML = loadError(error);
  }
}
