export const staffRoles = new Set(["owner", "admin", "teacher"]);
export const adminRoles = new Set(["owner", "admin"]);
export const roles = { owner: "Владелец", admin: "Администратор", teacher: "Преподаватель", student: "Ученик" };

export function createSession() {
  let user;
  let memberships = [];
  let studio;

  function preferenceKey() {
    return `yogaos.studio.${user.id}`;
  }

  return {
    get user() { return user; },
    get memberships() { return memberships; },
    get studio() { return studio; },
    establish(profile, organizations) {
      user = profile;
      memberships = organizations;
      const previousId = localStorage.getItem(preferenceKey());
      studio = memberships.find((entry) => entry.organization_id === previousId);
      if (!studio && memberships.length === 1) this.select(memberships[0].organization_id);
    },
    select(id) {
      studio = memberships.find((entry) => entry.organization_id === id);
      if (studio) localStorage.setItem(preferenceKey(), studio.organization_id);
      return studio;
    },
    add(organization) {
      memberships = [...memberships, {
        organization_id: organization.id, name: organization.name, slug: organization.slug, role: "owner",
      }];
      return this.select(organization.id);
    },
    clear() {
      user = undefined;
      studio = undefined;
      memberships = [];
    },
  };
}
