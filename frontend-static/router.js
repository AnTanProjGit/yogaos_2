const objectId = "[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}";
const uuid = new RegExp(`^${objectId}$`, "i");
const studentPath = new RegExp(`^/students/(${objectId})(?:/(edit|health|assignments)(?:/(${objectId}))?)?$`, "i");
const sourcePath = new RegExp(`^/library/(${objectId})(?:/chunks/(${objectId}))?$`, "i");
const aiHistoryPath = new RegExp(`^/ai/history(?:/(${objectId}))?$`, "i");
const atlasPath = new RegExp(`^/asanas/(${objectId})(/edit)?$`, "i");
const classPath = new RegExp(`^/classes/(${objectId})(/copy)?$`, "i");
const schedulePath = new RegExp(`^/schedules/(${objectId})$`, "i");

const sections = {
  "/": { section: "today", view: "today" },
  "/students": { section: "students", view: "list" },
  "/students/new": { section: "students", view: "new" },
  "/library": { section: "library", view: "list" },
  "/library/new": { section: "library", view: "new" },
  "/ai": { section: "ai", view: "ask" },
  "/chat": { section: "chat", view: "chat" },
  "/studio": { section: "studio", view: "members" },
  "/settings": { section: "settings", view: "settings" },
  "/classes": { section: "classes", view: "list" },
  "/classes/new": { section: "classes", view: "new" },
  "/schedules": { section: "schedule", view: "list" },
  "/schedules/new": { section: "schedule", view: "new" },
  "/asanas": { section: "atlas", view: "list" },
  "/asanas/new": { section: "atlas", view: "new" },
};

export function currentRoute() {
  const [path = "/", query] = (location.hash.slice(1) || "/").split("?", 2);
  const id = new URLSearchParams(query).get("studio");
  const studio = id && uuid.test(id) ? id.toLowerCase() : undefined;
  if (path === "/library/new" && new URLSearchParams(query).get("kind") === "file") {
    return { ...sections[path], file: true };
  }
  if (Object.hasOwn(sections, path)) return { ...sections[path], studio };
  const student = path.match(studentPath);
  if (student && (!student[3] || student[2].toLowerCase() === "assignments")) {
    return { section: "students", view: student[2]?.toLowerCase() || "detail", id: student[1].toLowerCase(),
      assignment: student[3]?.toLowerCase(), studio };
  }
  const source = path.match(sourcePath);
  if (source) return { section: "library", view: "source", id: source[1].toLowerCase(), chunk: source[2]?.toLowerCase(), studio };
  const aiHistory = path.match(aiHistoryPath);
  if (aiHistory) return { section: "ai", view: "history", id: aiHistory[1]?.toLowerCase(), studio };
  const atlas = path.match(atlasPath);
  if (atlas) return { section: "atlas", view: atlas[2] ? "edit" : "detail", id: atlas[1].toLowerCase(), studio };
  const plan = path.match(classPath);
  if (plan) return { section: "classes", view: plan[2] ? "copy" : "edit", id: plan[1].toLowerCase(), studio };
  const schedule = path.match(schedulePath);
  if (schedule) return { section: "schedule", view: "detail", id: schedule[1].toLowerCase(), studio };
  return { section: "missing", view: "missing" };
}

export function go(path, { replace = false } = {}) {
  const hash = `#${path}`;
  if (replace) history.replaceState(null, "", hash);
  else if (location.hash !== hash) location.hash = hash;
}
