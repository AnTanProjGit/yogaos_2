import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import multer from "multer";
import { ensureHydratedFromPostgres, persistToPostgres } from "./src/db/sync.ts";
import { getOrCreateFirebaseUser } from "./src/db/users.ts";
import { requireFirebaseAuth } from "./src/middleware/auth.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const isProd = process.env.NODE_ENV === "production";
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST;
const API_PREFIX = process.env.API_V1_PREFIX || "/api/v1";
const JWT_SECRET = process.env.JWT_SECRET_KEY || crypto.randomBytes(32).toString("hex");
const ACCESS_TTL_SEC = Number(process.env.ACCESS_TOKEN_EXPIRE_MINUTES || 60) * 60;
const REFRESH_TTL_SEC = Number(process.env.REFRESH_TOKEN_EXPIRE_DAYS || 7) * 86400;
const MAX_UPLOAD_BYTES = 32 * 1024 * 1024;

const ADMIN_ROLES = new Set(["owner", "admin"]);
const STUDIO_ROLES = new Set(["owner", "admin", "teacher"]);
const INTENSITY = { low: 0, moderate: 1, high: 2 };
const LEVEL_ORDER = { beginner: 0, intermediate: 1, advanced: 2 };
const STAFF_AGENTS = {
  general: "Ассистент",
  methodist: "Методист",
  editor: "Редактор",
};
const NO_YOGA_ANSWER =
  "В одобренных материалах студии нет ответа. Задайте вопрос о занятиях йогой, практике или философии йоги.";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const ALLOWED_EXTENSIONS = new Map([
  [".txt", "text/plain; charset=utf-8"],
  [".md", "text/markdown; charset=utf-8"],
  [".csv", "text/csv; charset=utf-8"],
  [".json", "application/json; charset=utf-8"],
  [".pdf", "application/pdf"],
  [".docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
  [".png", "image/png"],
  [".jpg", "image/jpeg"],
  [".jpeg", "image/jpeg"],
  [".gif", "image/gif"],
  [".webp", "image/webp"],
  [".mp4", "video/mp4"],
  [".m4v", "video/mp4"],
  [".mov", "video/quicktime"],
  [".webm", "video/webm"],
]);

// --- Security helpers ---
function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(String(password), salt, 64).toString("hex");
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  const [salt, keyHex] = String(stored || "").split(":");
  if (!salt || !keyHex) return false;
  const candidate = crypto.scryptSync(String(password), salt, 64);
  const expected = Buffer.from(keyHex, "hex");
  if (candidate.length !== expected.length) return false;
  return crypto.timingSafeEqual(candidate, expected);
}

function signToken(sub, type, ttlSec) {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const payload = Buffer.from(JSON.stringify({ sub, type, iat: now, exp: now + ttlSec })).toString("base64url");
  const sig = crypto.createHmac("sha256", JWT_SECRET).update(`${header}.${payload}`).digest("base64url");
  return `${header}.${payload}.${sig}`;
}

function verifyToken(token, expectedType) {
  const parts = String(token || "").split(".");
  if (parts.length !== 3) return null;
  const [header, payload, sig] = parts;
  const expected = crypto.createHmac("sha256", JWT_SECRET).update(`${header}.${payload}`).digest("base64url");
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (parsed.type !== expectedType) return null;
    if (typeof parsed.exp !== "number" || parsed.exp < Math.floor(Date.now() / 1000)) return null;
    return parsed.sub;
  } catch {
    return null;
  }
}

function tokenPair(userId) {
  return {
    access_token: signToken(userId, "access", ACCESS_TTL_SEC),
    refresh_token: signToken(userId, "refresh", REFRESH_TTL_SEC),
    token_type: "bearer",
  };
}

function sha256Hex(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function isValidTimezone(tz) {
  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

function datePartsInZone(date, tz) {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
  const parts = {};
  for (const part of formatter.formatToParts(date)) {
    if (part.type !== "literal") parts[part.type] = Number(part.value);
  }
  if (parts.hour === 24) parts.hour = 0;
  return parts;
}

function zonedNaiveToUtc(naiveStr, tz) {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?/.exec(String(naiveStr || ""));
  if (!match) return null;
  const [, y, m, d, h, min, s] = match;
  const targetUtc = Date.UTC(Number(y), Number(m) - 1, Number(d), Number(h), Number(min), Number(s || 0));
  let guess = targetUtc;
  for (let i = 0; i < 3; i += 1) {
    const p = datePartsInZone(new Date(guess), tz);
    const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
    const diff = targetUtc - asUtc;
    if (diff === 0) break;
    guess += diff;
  }
  const verify = datePartsInZone(new Date(guess), tz);
  if (
    verify.year !== Number(y) ||
    verify.month !== Number(m) ||
    verify.day !== Number(d) ||
    verify.hour !== Number(h) ||
    verify.minute !== Number(min)
  ) {
    return null;
  }
  return new Date(guess);
}

function dateOnlyInZone(date, tz) {
  const p = datePartsInZone(date, tz);
  return `${String(p.year).padStart(4, "0")}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
}

function addDaysToDateStr(dateStr, days) {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
}

function currentMonthIso() {
  const now = new Date();
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}-01`;
}

// --- In-memory datastore ---
const users = new Map();
const organizations = new Map();
const memberships = new Map();
const settingsStore = new Map();
const students = new Map();
const healthProfiles = new Map();
const healthAudit = [];
const classes = new Map();
const classAssignments = new Map();
const schedules = new Map();
const bookings = new Map();
const payments = new Map();
const subscriptionPlans = new Map();
const crmLeads = new Map();
const paymentSchedules = new Map();
const knowledgeSources = new Map();
const knowledgeFiles = new Map();
const knowledgeChunks = new Map();
const aiRequests = new Map();
const invitations = new Map();
const maxAccounts = new Map();
const maxLinkCodes = new Map();

function defaultExercises() {
  return [
    {
      id: "11111111-1111-4111-8111-111111111101",
      title: "Тадасана (Поза горы)",
      group: "standing",
      intensity: "low",
      tags: ["standing", "balance", "spine"],
      kind: "asana",
      level: "beginner",
      english_name: "Mountain Pose",
      sanskrit_name: "Tadasana",
      technique: "Стопы на ширине таза или вместе, вес распределён равномерно по трём точкам опоры. Макушка тянется вверх, грудная клетка раскрыта, плечи мягко опущены.",
      props: [],
    },
    {
      id: "11111111-1111-4111-8111-111111111102",
      title: "Вирабхадрасана II (Воин II)",
      group: "standing",
      intensity: "moderate",
      tags: ["standing", "knees", "hips", "strength"],
      kind: "asana",
      level: "beginner",
      english_name: "Warrior II",
      sanskrit_name: "Virabhadrasana II",
      technique: "Широкая стойка, переднее колено строго над пяткой и направлено ко второму пальцу стопы. Таз раскрыт в сторону, взгляд поверх передней ладони.",
      props: ["Блок"],
    },
    {
      id: "11111111-1111-4111-8111-111111111103",
      title: "Уткатасана (Поза стула)",
      group: "standing",
      intensity: "high",
      tags: ["standing", "knees", "strength", "cardio"],
      kind: "asana",
      level: "intermediate",
      english_name: "Chair Pose",
      sanskrit_name: "Utkatasana",
      technique: "Сгибаем колени и уводим таз назад, сохраняя вес в пятках и нейтральный изгиб поясницы. Руки вытянуты вверх на линии ушей.",
      props: ["Блок между бедрами"],
    },
    {
      id: "11111111-1111-4111-8111-111111111110",
      title: "Врикшасана (Поза дерева)",
      group: "standing",
      intensity: "low",
      tags: ["standing", "balance", "hips"],
      kind: "asana",
      level: "beginner",
      english_name: "Tree Pose",
      sanskrit_name: "Vrksasana",
      technique: "Опорная нога вытянута, стопа второй ноги на щиколотке или внутренней поверхности бедра (не на колене). Взгляд в неподвижную точку перед собой.",
      props: ["Стена при необходимости"],
    },
    {
      id: "11111111-1111-4111-8111-111111111111",
      title: "Триконасана (Поза треугольника)",
      group: "standing",
      intensity: "moderate",
      tags: ["standing", "hamstrings", "spine", "hips"],
      kind: "asana",
      level: "beginner",
      english_name: "Triangle Pose",
      sanskrit_name: "Trikonasana",
      technique: "Прямые ноги, вытягиваем оба бока равномерно, нижняя ладонь на голени или блоке. Грудная клетка раскрыта, шея нейтральна.",
      props: ["Блок"],
    },
    {
      id: "11111111-1111-4111-8111-111111111104",
      title: "Баласана (Поза ребёнка)",
      group: "restorative",
      intensity: "low",
      tags: ["restorative", "hips", "knees", "back"],
      kind: "relaxation",
      level: "beginner",
      english_name: "Child's Pose",
      sanskrit_name: "Balasana",
      technique: "Таз опущен к пяткам, лоб на коврике или на блоке. Дыхание мягкое и широкое в задние рёбра и поясницу.",
      props: ["Болстер", "Одеяло"],
    },
    {
      id: "11111111-1111-4111-8111-111111111105",
      title: "Шавасана",
      group: "restorative",
      intensity: "low",
      tags: ["relaxation", "restorative"],
      kind: "relaxation",
      level: "beginner",
      english_name: "Corpse Pose",
      sanskrit_name: "Savasana",
      technique: "Лёжа на спине, стопы естественно разведены, ладони раскрыты вверх. Полное отпускание мышечного и ментального напряжения.",
      props: ["Одеяло", "Валик под колени"],
    },
    {
      id: "11111111-1111-4111-8111-111111111112",
      title: "Випарита Карани у стены",
      group: "restorative",
      intensity: "low",
      tags: ["restorative", "inversion", "back"],
      kind: "relaxation",
      level: "beginner",
      english_name: "Legs Up the Wall",
      sanskrit_name: "Viparita Karani",
      technique: "Таз близко к стене или на мягком болстере, ноги спокойно вытянуты вверх. Восстанавливает венозный отток и успокаивает нервную систему.",
      props: ["Болстер", "Одеяло"],
    },
    {
      id: "11111111-1111-4111-8111-111111111106",
      title: "Диафрагмальное дыхание",
      group: "breath",
      intensity: "low",
      tags: ["breath", "calm"],
      kind: "breathing",
      level: "beginner",
      english_name: "Diaphragmatic Breathing",
      sanskrit_name: "Dirga Pranayama",
      technique: "Спокойный вдох через нос с мягким расширением живота и нижних рёбер, ровный удлинённый выдох без напряжения горла.",
      props: ["Подушка для сидения"],
    },
    {
      id: "11111111-1111-4111-8111-111111111113",
      title: "Нади Шодхана",
      group: "breath",
      intensity: "low",
      tags: ["breath", "calm", "balance"],
      kind: "breathing",
      level: "intermediate",
      english_name: "Alternate Nostril Breathing",
      sanskrit_name: "Nadi Shodhana",
      technique: "Попеременное мягкое дыхание через левую и правую ноздри в ровном ритме без форсирования и задержек на первом этапе.",
      props: ["Блок", "Одеяло"],
    },
    {
      id: "11111111-1111-4111-8111-111111111107",
      title: "Наблюдение за дыханием",
      group: "meditation",
      intensity: "low",
      tags: ["meditation", "calm"],
      kind: "meditation",
      level: "beginner",
      english_name: "Breath Awareness",
      sanskrit_name: "Anapana",
      technique: "Удобное положение сидя с прямой спиной. Мягко отслеживаем естественный вдох и выдох, возвращая внимание при отвлечении.",
      props: ["Блок", "Одеяло"],
    },
    {
      id: "11111111-1111-4111-8111-111111111108",
      title: "Адхо Мукха Шванасана (Собака мордой вниз)",
      group: "inversion",
      intensity: "moderate",
      tags: ["inversion", "wrists", "shoulders", "hamstrings"],
      kind: "asana",
      level: "beginner",
      english_name: "Downward-Facing Dog",
      sanskrit_name: "Adho Mukha Svanasana",
      technique: "Плотно отталкиваемся всей ладонью, вытягиваем спину от запястий до седалищных костей. Колени можно слегка согнуть для длины поясницы.",
      props: ["Блоки"],
    },
    {
      id: "11111111-1111-4111-8111-111111111109",
      title: "Марджариасана — Битиласана (Кошка — Корова)",
      group: "inversion",
      intensity: "low",
      tags: ["spine", "wrists", "gentle"],
      kind: "asana",
      level: "beginner",
      english_name: "Cat-Cow",
      sanskrit_name: "Marjaryasana-Bitilasana",
      technique: "Плавное сгибание и разгибание позвоночника на вдохе и выдохе в ритме спокойного дыхания.",
      props: ["Одеяло под колени"],
    },
    {
      id: "11111111-1111-4111-8111-111111111114",
      title: "Уттхита Паршваконасана (Боковой угол)",
      group: "standing",
      intensity: "high",
      tags: ["standing", "hips", "shoulders", "strength"],
      kind: "asana",
      level: "advanced",
      english_name: "Extended Side Angle",
      sanskrit_name: "Utthita Parsvakonasana",
      technique: "Глубокий выпад, одна прямая линия от внешней стопы до кончиков пальцев верхней руки. Плечи отведены от ушей.",
      props: ["Блок"],
    },
  ];
}

function defaultStudioConfig(exercises = defaultExercises()) {
  return {
    search_backend: "keywords",
    rag_chunk_size: 900,
    rag_chunk_overlap: 120,
    rag_top_k: 5,
    llm_provider: "none",
    llm_model: "gemini-2.5-flash",
    llm_endpoint: "",
    agent: "tutor",
    context_tokens: 4096,
    max_output_tokens: 512,
    monthly_token_limit: 100000,
    teacher_health_access: true,
    timezone: "Europe/Moscow",
    exercises,
  };
}

function getOrCreateSettings(orgId) {
  if (!settingsStore.has(orgId)) {
    settingsStore.set(orgId, {
      version: 1,
      config: defaultStudioConfig(),
      usage: { input_tokens: 0, output_tokens: 0, requests: 0 },
    });
  }
  return settingsStore.get(orgId);
}

function splitIntoChunks(text) {
  const clean = String(text || "").replace(/\r\n/g, "\n").trim();
  if (!clean) return [];
  const paragraphs = clean.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
  const chunks = [];
  let buffer = "";
  for (const para of paragraphs) {
    if ((buffer + "\n\n" + para).length > 900 && buffer) {
      chunks.push(buffer.trim());
      buffer = para;
    } else {
      buffer = buffer ? `${buffer}\n\n${para}` : para;
    }
  }
  if (buffer.trim()) chunks.push(buffer.trim());
  return chunks.length ? chunks : [clean.slice(0, 900)];
}

function indexSource(source, rawText) {
  for (const [chunkId, chunk] of knowledgeChunks.entries()) {
    if (chunk.source_id === source.id) knowledgeChunks.delete(chunkId);
  }
  const combined = [rawText || source.raw_content || "", source.context || ""].filter(Boolean).join("\n\n").trim();
  const pieces = splitIntoChunks(combined);
  if (pieces.length === 0) {
    source.status = "empty";
    source.indexed_at = new Date().toISOString();
    source.processing_error = null;
    return;
  }
  pieces.forEach((content, idx) => {
    const chunkId = crypto.randomUUID();
    knowledgeChunks.set(chunkId, {
      id: chunkId,
      source_id: source.id,
      organization_id: source.organization_id,
      chunk_index: idx,
      content,
    });
  });
  source.status = "indexed";
  source.indexed_at = new Date().toISOString();
  source.processing_error = null;
}

function searchKnowledge(orgId, query, limit = 5, { studentOnly = false } = {}) {
  const words = String(query || "")
    .toLowerCase()
    .split(/[^a-zа-яё0-9]+/i)
    .filter((w) => w.length >= 2);
  const results = [];
  for (const chunk of knowledgeChunks.values()) {
    if (chunk.organization_id !== orgId) continue;
    const source = knowledgeSources.get(chunk.source_id);
    if (!source || source.status !== "indexed") continue;
    if (studentOnly && !source.student_visible) continue;
    const haystack = `${source.title} ${chunk.content}`.toLowerCase();
    let score = 0;
    for (const word of words) {
      if (haystack.includes(word)) score += 1.2;
      const stem = word.length > 4 ? word.slice(0, -2) : word;
      if (stem.length >= 3 && haystack.includes(stem)) score += 0.6;
    }
    if (score > 0 || words.length === 0) {
      results.push({ chunk, source, score });
    }
  }
  results.sort((a, b) => b.score - a.score || a.chunk.chunk_index - b.chunk.chunk_index);
  return results.slice(0, limit);
}

// --- Smart sequence draft builder (deterministic, uses studio atlas) ---
function buildSmartDraft(orgId, { target_minutes = 60, level = "beginner", objective = "" } = {}) {
  const { config } = getOrCreateSettings(orgId);
  const maxLvl = LEVEL_ORDER[level] ?? 0;
  const pool = config.exercises.filter((e) => (LEVEL_ORDER[e.level] ?? 0) <= maxLvl);
  const sourcePool = pool.length >= 3 ? pool : config.exercises;
  const lowerObj = String(objective || "").toLowerCase();

  const pickBy = (pred, fallbackList) => {
    const matches = sourcePool.filter(pred);
    if (matches.length) return matches;
    return fallbackList.filter(pred);
  };

  const breathPool = pickBy((e) => e.kind === "breathing", config.exercises);
  const meditationPool = pickBy((e) => e.kind === "meditation", config.exercises);
  const relaxPool = pickBy((e) => e.kind === "relaxation", config.exercises);
  const asanaPool = pickBy((e) => e.kind === "asana", config.exercises);

  const chosen = [];
  const addUnique = (ex, note, share) => {
    if (!ex || chosen.some((c) => c.exercise_id === ex.id)) return;
    chosen.push({
      id: crypto.randomUUID(),
      exercise_id: ex.id,
      minutes: 5,
      note,
      share,
    });
  };

  const wantsCalm = /расслаб|вечер|сон|антистресс|восстан|мягк|спин/i.test(lowerObj);
  if (breathPool[0]) addUnique(breathPool[0], "Настройка на практику и ровный ритм дыхания", 0.14);
  if (wantsCalm && meditationPool[0]) {
    addUnique(meditationPool[0], "Короткая центрирующая пауза", 0.12);
  }

  const warmups = asanaPool.filter((e) => e.intensity === "low").sort((a, b) => a.title.localeCompare(b.title));
  const mains = asanaPool.filter((e) => e.intensity !== "low");

  if (warmups[0]) addUnique(warmups[0], "Мягкая разминка и выравнивание", 0.16);
  if (!wantsCalm && mains[0]) addUnique(mains[0], "Основной рабочий блок", 0.18);
  if (mains[1]) addUnique(mains[1], "Углубление формы, контроль дыхания", 0.16);
  if (warmups[1]) addUnique(warmups[1], "Стабилизация и баланс", 0.12);
  if (wantsCalm && mains[0]) addUnique(mains[0], "Плавная компенсация и вытяжение", 0.14);

  const restorative = relaxPool.find((e) => !/шавасана/i.test(e.title));
  const savasana = relaxPool.find((e) => /шавасана/i.test(e.title)) || relaxPool[0];
  if (restorative) addUnique(restorative, "Переход к восстановлению", 0.14);
  if (savasana) addUnique(savasana, "Финальное глубокое расслабление", 0.18);

  if (!chosen.length) return [];
  const totalShares = chosen.reduce((acc, item) => acc + item.share, 0);
  const clampedTarget = Math.max(15, Math.min(180, Number(target_minutes) || 60));
  let assigned = 0;
  const blocks = chosen.map((item, idx) => {
    const isLast = idx === chosen.length - 1;
    const mins = isLast
      ? Math.max(5, clampedTarget - assigned)
      : Math.max(3, Math.round((item.share / totalShares) * clampedTarget));
    assigned += mins;
    return {
      id: item.id,
      exercise_id: item.exercise_id,
      minutes: Math.min(120, mins),
      note: item.note,
    };
  });
  return blocks;
}

// --- Health & practice helpers ---
function exerciseConflicts(exercise, details) {
  const reasons = [];
  if ((INTENSITY[exercise.intensity] ?? 0) > (INTENSITY[details.max_intensity] ?? 0)) {
    reasons.push("Интенсивность выше указанного ограничения.");
  }
  const blockedSet = new Set(details.blocked_tags || []);
  const conflicts = (exercise.tags || []).filter((t) => blockedSet.has(t)).sort();
  if (conflicts.length) {
    reasons.push("Ограничения по меткам: " + [...new Set(conflicts)].join(", "));
  }
  return reasons;
}

function checkPractice(student, profile, catalogMap, exerciseIds) {
  const details = profile?.details || null;
  const stopReasons = [];
  if (!student.is_active) stopReasons.push("Карточка ученика в архиве.");
  if (!details) {
    stopReasons.push("Согласие и ограничения ученика ещё не зафиксированы.");
  } else if (details.review_level === "pending") {
    stopReasons.push("План требует проверки специалистом.");
  } else if (details.review_level === "hold") {
    stopReasons.push("В карточке указана приостановка практики.");
  }
  const seen = new Set();
  const out = [];
  for (const id of exerciseIds) {
    if (seen.has(id)) continue;
    seen.add(id);
    const exercise = catalogMap.get(id);
    let reasons = [...stopReasons];
    let alternatives = [];
    if (!exercise) {
      reasons.push("Упражнение удалено из атласа. Замените блок.");
    } else if (!reasons.length && details) {
      reasons = exerciseConflicts(exercise, details);
      if (reasons.length) {
        alternatives = [...catalogMap.values()]
          .filter(
            (cand) =>
              cand.id !== id &&
              cand.group === exercise.group &&
              cand.kind === exercise.kind &&
              exerciseConflicts(cand, details).length === 0,
          )
          .slice(0, 5);
      }
    }
    out.push({
      id,
      status: reasons.length ? "blocked" : "no_conflict",
      reasons,
      alternatives,
    });
  }
  return out;
}

function studentAlias(studentId) {
  return `У-${studentId.slice(0, 6).toUpperCase()}`;
}

function studentDisplayName(student, role) {
  return ADMIN_ROLES.has(role) ? student.full_name : studentAlias(student.id);
}

function serializeStudent(student, role) {
  const isAdmin = ADMIN_ROLES.has(role);
  return {
    id: student.id,
    organization_id: student.organization_id,
    full_name: studentDisplayName(student, role),
    email: isAdmin ? student.email : null,
    phone: isAdmin ? student.phone : null,
    notes: isAdmin ? student.notes : null,
    is_active: student.is_active,
    created_at: student.created_at,
    anonymized_at: student.anonymized_at,
    account_linked: Boolean(student.user_id),
  };
}

function serializeSource(source, withContext = false) {
  const file = knowledgeFiles.get(source.id);
  const chunkCount = [...knowledgeChunks.values()].filter((c) => c.source_id === source.id).length;
  const out = {
    id: source.id,
    organization_id: source.organization_id,
    title: source.title,
    source_type: source.source_type,
    status: source.status,
    created_at: source.created_at,
    indexed_at: source.indexed_at,
    processing_error: source.processing_error || null,
    student_visible: Boolean(source.student_visible),
    chunk_count: chunkCount,
    file: file
      ? { filename: file.filename, media_type: file.media_type, size_bytes: file.size_bytes }
      : null,
  };
  if (withContext) out.context = source.context || null;
  return out;
}

function scheduleCounts(scheduleId) {
  let confirmed = 0;
  let waitlisted = 0;
  for (const b of bookings.values()) {
    if (b.schedule_id !== scheduleId) continue;
    if (b.status === "confirmed") confirmed += 1;
    else if (b.status === "waitlisted") waitlisted += 1;
  }
  return { confirmed, waitlisted };
}

function serializeSchedule(entry, detailed = false) {
  const { confirmed, waitlisted } = scheduleCounts(entry.id);
  const base = {
    id: entry.id,
    series_id: entry.series_id,
    class_id: entry.class_id,
    class_version: entry.class_version,
    title: entry.plan.title,
    instructor_id: entry.instructor_id,
    instructor_name: entry.instructor_name,
    room: entry.room,
    timezone: entry.timezone,
    starts_at: entry.starts_at,
    ends_at: entry.ends_at,
    capacity: entry.capacity,
    waitlist_enabled: entry.waitlist_enabled,
    cancelled_at: entry.cancelled_at,
    confirmed,
    waitlisted,
  };
  if (detailed) {
    return { ...base, plan: entry.plan, exercises: entry.exercises };
  }
  return base;
}

function findLinkedStudent(orgId, userId) {
  for (const s of students.values()) {
    if (s.organization_id === orgId && s.user_id === userId && s.is_active && !s.anonymized_at) {
      return s;
    }
  }
  return null;
}

function promoteWaitlist(schedule, actorId, catalogMap, available) {
  if (available <= 0 || !schedule.waitlist_enabled) return available;
  const queued = [...bookings.values()]
    .filter((b) => b.schedule_id === schedule.id && b.status === "waitlisted")
    .sort((a, b) => a.requested_at.localeCompare(b.requested_at) || a.id.localeCompare(b.id));
  const frozenMap = new Map(schedule.exercises.map((e) => [e.id, e]));
  for (const b of queued) {
    const s = students.get(b.student_id);
    if (!s || !s.is_active) continue;
    const prof = healthProfiles.get(s.id) || null;
    const checksLive = checkPractice(s, prof, catalogMap, schedule.exercises.map((e) => e.id));
    const checksFrozen = checkPractice(s, prof, frozenMap, schedule.exercises.map((e) => e.id));
    if ([...checksLive, ...checksFrozen].every((c) => c.status === "no_conflict")) {
      b.status = "confirmed";
      healthAudit.push({
        id: crypto.randomUUID(),
        student_id: s.id,
        actor_id: actorId,
        actor_name: users.get(actorId)?.full_name || null,
        action: "schedule_check",
        created_at: new Date().toISOString(),
      });
      available -= 1;
      if (available <= 0) break;
    }
  }
  return available;
}

function formatPlanExport(plan, exercisesMap) {
  const lines = [plan.title];
  if (plan.objective) lines.push(`Цель: ${plan.objective}`);
  lines.push(`Целевая длительность: ${plan.target_minutes} мин`);
  lines.push("");
  plan.blocks.forEach((b, idx) => {
    const ex = exercisesMap.get(b.exercise_id);
    lines.push(`${idx + 1}. ${ex ? ex.title : "Упражнение"} — ${b.minutes} мин`);
    if (b.note) lines.push(`   ${b.note}`);
  });
  return lines.join("\n") + "\n";
}

// --- Seed realistic demo studio data ---
function seed() {
  const now = new Date();
  const iso = (offsetMs = 0) => new Date(now.getTime() + offsetMs).toISOString();

  const ownerId = "00000000-0000-4000-8000-000000000001";
  const teacherId = "00000000-0000-4000-8000-000000000002";
  const studentUserId = "00000000-0000-4000-8000-000000000003";
  const orgId = "00000000-0000-4000-8000-000000000010";

  users.set(ownerId, {
    id: ownerId,
    email: "anna@yogaos.ru",
    password_hash: hashPassword("yogaos123"),
    full_name: "Анна Петрова",
    is_active: true,
  });
  users.set(teacherId, {
    id: teacherId,
    email: "elena@yogaos.ru",
    password_hash: hashPassword("yogaos123"),
    full_name: "Елена Соколова",
    is_active: true,
  });
  users.set(studentUserId, {
    id: studentUserId,
    email: "maria@example.com",
    password_hash: hashPassword("yogaos123"),
    full_name: "Мария Волкова",
    is_active: true,
  });

  organizations.set(orgId, {
    id: orgId,
    name: "Тихий сад",
    slug: "tihiy-sad",
    created_at: iso(-86400_000 * 30),
  });

  const mem1 = crypto.randomUUID();
  const mem2 = crypto.randomUUID();
  const mem3 = crypto.randomUUID();
  memberships.set(mem1, { id: mem1, organization_id: orgId, user_id: ownerId, role: "owner" });
  memberships.set(mem2, { id: mem2, organization_id: orgId, user_id: teacherId, role: "teacher" });
  memberships.set(mem3, { id: mem3, organization_id: orgId, user_id: studentUserId, role: "student" });

  const exercises = defaultExercises();
  settingsStore.set(orgId, {
    version: 1,
    config: defaultStudioConfig(exercises),
    usage: { input_tokens: 1420, output_tokens: 580, requests: 3 },
  });

  const studentList = [
    {
      id: "22222222-2222-4222-8222-222222222201",
      full_name: "Мария Волкова",
      email: "maria@example.com",
      phone: "+7 999 123-45-67",
      notes: "Предпочитает утреннюю мягкую практику, любит дыхательные блоки.",
      is_active: true,
      created_at: iso(-86400_000 * 18),
      user_id: studentUserId,
      health: { conditions: [], review_level: "standard", max_intensity: "high", blocked_tags: [] },
    },
    {
      id: "22222222-2222-4222-8222-222222222202",
      full_name: "Дмитрий Орлов",
      email: "dmitry@example.com",
      phone: "+7 999 234-56-78",
      notes: "Занимается 6 месяцев, цель — мобильность плечевого пояса и спокойный сон.",
      is_active: true,
      created_at: iso(-86400_000 * 14),
      user_id: null,
      health: { conditions: [], review_level: "standard", max_intensity: "moderate", blocked_tags: [] },
    },
    {
      id: "22222222-2222-4222-8222-222222222203",
      full_name: "Ольга Смирнова",
      email: "olga@example.com",
      phone: "+7 999 345-67-89",
      notes: "Чувствительные колени — всегда предлагать плед или альтернативу без опоры на колени.",
      is_active: true,
      created_at: iso(-86400_000 * 10),
      user_id: null,
      health: {
        conditions: ["Чувствительные колени"],
        review_level: "adapted",
        max_intensity: "low",
        blocked_tags: ["knees"],
      },
    },
    {
      id: "22222222-2222-4222-8222-222222222204",
      full_name: "Игорь Ковалёв",
      email: "igor@example.com",
      phone: "+7 999 456-78-90",
      notes: "Новичок, ждёт первичного разбора анкеты перед записью в интенсивные группы.",
      is_active: true,
      created_at: iso(-86400_000 * 6),
      user_id: null,
      health: {
        conditions: ["Дискомфорт в запястьях при опоре"],
        review_level: "pending",
        max_intensity: "low",
        blocked_tags: ["wrists"],
      },
    },
    {
      id: "22222222-2222-4222-8222-222222222205",
      full_name: "Наталья Морозова",
      email: "natalia@example.com",
      phone: "+7 999 567-89-01",
      notes: "Регулярно посещает вечерние восстановительные практики.",
      is_active: true,
      created_at: iso(-86400_000 * 3),
      user_id: null,
      health: { conditions: [], review_level: "standard", max_intensity: "high", blocked_tags: [] },
    },
    {
      id: "22222222-2222-4222-8222-222222222206",
      full_name: "Алексей Захаров",
      email: "alexey@example.com",
      phone: "+7 999 678-90-12",
      notes: "Переехал в другой город, временно в архиве.",
      is_active: false,
      created_at: iso(-86400_000 * 28),
      user_id: null,
      health: null,
    },
  ];

  for (const s of studentList) {
    students.set(s.id, {
      id: s.id,
      organization_id: orgId,
      full_name: s.full_name,
      email: s.email,
      phone: s.phone,
      notes: s.notes,
      is_active: s.is_active,
      created_at: s.created_at,
      anonymized_at: null,
      user_id: s.user_id,
    });
    if (s.health) {
      healthProfiles.set(s.id, {
        version: crypto.randomUUID(),
        consent_recorded_at: s.created_at,
        consent_version: "v1",
        updated_at: s.created_at,
        details: s.health,
      });
      healthAudit.push({
        id: crypto.randomUUID(),
        student_id: s.id,
        actor_id: ownerId,
        actor_name: "Анна Петрова",
        action: "update",
        created_at: s.created_at,
      });
    }
  }

  const byId = (id) => exercises.find((e) => e.id === id);

  const plan1 = {
    id: "33333333-3333-4333-8333-333333333301",
    organization_id: orgId,
    title: "Утренняя хатха",
    objective: "Мягкое пробуждение позвоночника, дыхание и спокойная концентрация.",
    target_minutes: 60,
    is_template: false,
    version: 1,
    updated_at: iso(-86400_000 * 3),
    blocks: [
      { id: crypto.randomUUID(), exercise_id: "11111111-1111-4111-8111-111111111106", minutes: 10, note: "Настройка дыхания" },
      { id: crypto.randomUUID(), exercise_id: "11111111-1111-4111-8111-111111111109", minutes: 10, note: "Плавная разминка спины" },
      { id: crypto.randomUUID(), exercise_id: "11111111-1111-4111-8111-111111111101", minutes: 10, note: "Выравнивание стоп и корпуса" },
      { id: crypto.randomUUID(), exercise_id: "11111111-1111-4111-8111-111111111102", minutes: 15, note: "Воин II с упором на устойчивость" },
      { id: crypto.randomUUID(), exercise_id: "11111111-1111-4111-8111-111111111105", minutes: 15, note: "Полное расслабление" },
    ],
  };
  const plan2 = {
    id: "33333333-3333-4333-8333-333333333302",
    organization_id: orgId,
    title: "Восстанавливающая практика",
    objective: "Снятие напряжения, мягкое вытяжение и глубокий выдох.",
    target_minutes: 45,
    is_template: false,
    version: 1,
    updated_at: iso(-86400_000 * 2),
    blocks: [
      { id: crypto.randomUUID(), exercise_id: "11111111-1111-4111-8111-111111111106", minutes: 10, note: "Длинный выдох 4–6" },
      { id: crypto.randomUUID(), exercise_id: "11111111-1111-4111-8111-111111111112", minutes: 15, note: "Ноги у стены на болстере" },
      { id: crypto.randomUUID(), exercise_id: "11111111-1111-4111-8111-111111111105", minutes: 20, note: "Тишина и тёплый плед" },
    ],
  };
  const plan3 = {
    id: "33333333-3333-4333-8333-333333333303",
    organization_id: orgId,
    title: "Баланс и мобильность (шаблон)",
    objective: "Универсальный каркас для новичков на 60 минут.",
    target_minutes: 60,
    is_template: true,
    version: 1,
    updated_at: iso(-86400_000 * 1),
    blocks: [
      { id: crypto.randomUUID(), exercise_id: "11111111-1111-4111-8111-111111111107", minutes: 8, note: "Наблюдение за дыханием" },
      { id: crypto.randomUUID(), exercise_id: "11111111-1111-4111-8111-111111111109", minutes: 10, note: "Раскрытие грудного отдела" },
      { id: crypto.randomUUID(), exercise_id: "11111111-1111-4111-8111-111111111110", minutes: 12, note: "Поза дерева у стены" },
      { id: crypto.randomUUID(), exercise_id: "11111111-1111-4111-8111-111111111111", minutes: 15, note: "Триконасана с блоками" },
      { id: crypto.randomUUID(), exercise_id: "11111111-1111-4111-8111-111111111105", minutes: 15, note: "Шавасана" },
    ],
  };
  [plan1, plan2, plan3].forEach((p) => classes.set(p.id, p));

  const snapshot = (p) => ({
    title: p.title,
    objective: p.objective,
    target_minutes: p.target_minutes,
    is_template: false,
    blocks: p.blocks,
  });
  const planExercises = (p) => [...new Set(p.blocks.map((b) => b.exercise_id))].map(byId).filter(Boolean);

  // Schedule 0: started 20 min ago so attendance can be marked immediately!
  const activeStart = new Date(now.getTime() - 20 * 60_000);
  const activeEnd = new Date(activeStart.getTime() + 60 * 60_000);
  const schActive = {
    id: "44444444-4444-4444-8444-444444444400",
    organization_id: orgId,
    series_id: null,
    class_id: plan1.id,
    class_version: plan1.version,
    instructor_id: ownerId,
    instructor_name: "Анна Петрова",
    room: "Зал света",
    room_key: "зал света",
    timezone: "Europe/Moscow",
    starts_at: activeStart.toISOString(),
    ends_at: activeEnd.toISOString(),
    capacity: 10,
    waitlist_enabled: true,
    cancelled_at: null,
    plan: snapshot(plan1),
    exercises: planExercises(plan1),
  };

  // Schedule 1: tomorrow morning
  const t1Start = new Date(now.getTime() + 86400_000);
  t1Start.setUTCHours(7, 0, 0, 0);
  const t1End = new Date(t1Start.getTime() + 60 * 60_000);
  const sch1 = {
    id: "44444444-4444-4444-8444-444444444401",
    organization_id: orgId,
    series_id: "44444444-4444-4444-8444-444444444401",
    class_id: plan1.id,
    class_version: plan1.version,
    instructor_id: teacherId,
    instructor_name: "Елена Соколова",
    room: "Зал света",
    room_key: "зал света",
    timezone: "Europe/Moscow",
    starts_at: t1Start.toISOString(),
    ends_at: t1End.toISOString(),
    capacity: 12,
    waitlist_enabled: true,
    cancelled_at: null,
    plan: snapshot(plan1),
    exercises: planExercises(plan1),
  };

  // Schedule 2: tomorrow evening restorative
  const t2Start = new Date(now.getTime() + 86400_000);
  t2Start.setUTCHours(16, 30, 0, 0);
  const t2End = new Date(t2Start.getTime() + 60 * 60_000);
  const sch2 = {
    id: "44444444-4444-4444-8444-444444444402",
    organization_id: orgId,
    series_id: null,
    class_id: plan2.id,
    class_version: plan2.version,
    instructor_id: ownerId,
    instructor_name: "Анна Петрова",
    room: "Тихая студия",
    room_key: "тихая студия",
    timezone: "Europe/Moscow",
    starts_at: t2Start.toISOString(),
    ends_at: t2End.toISOString(),
    capacity: 8,
    waitlist_enabled: true,
    cancelled_at: null,
    plan: snapshot(plan2),
    exercises: planExercises(plan2),
  };

  // Schedule 3: in 3 days
  const t3Start = new Date(now.getTime() + 3 * 86400_000);
  t3Start.setUTCHours(7, 0, 0, 0);
  const t3End = new Date(t3Start.getTime() + 60 * 60_000);
  const sch3 = {
    id: "44444444-4444-4444-8444-444444444403",
    organization_id: orgId,
    series_id: null,
    class_id: plan1.id,
    class_version: plan1.version,
    instructor_id: teacherId,
    instructor_name: "Елена Соколова",
    room: "Зал света",
    room_key: "зал света",
    timezone: "Europe/Moscow",
    starts_at: t3Start.toISOString(),
    ends_at: t3End.toISOString(),
    capacity: 12,
    waitlist_enabled: true,
    cancelled_at: null,
    plan: snapshot(plan1),
    exercises: planExercises(plan1),
  };

  [schActive, sch1, sch2, sch3].forEach((s) => schedules.set(s.id, s));

  // Bookings
  const addBooking = (scheduleId, studentId, status, confirmedOffset, paymentObj) => {
    const id = crypto.randomUUID();
    bookings.set(id, {
      id,
      schedule_id: scheduleId,
      student_id: studentId,
      status,
      attendance: null,
      requested_at: iso(-3600_000 * 6),
      confirmed_at: confirmedOffset !== null ? iso(confirmedOffset) : null,
      adapted_plan: null,
    });
    if (paymentObj) payments.set(id, paymentObj);
  };

  addBooking(schActive.id, "22222222-2222-4222-8222-222222222201", "confirmed", -3600_000 * 3, { amount_minor: 140000, status: "paid", updated_at: iso(-3600_000 * 2) });
  addBooking(schActive.id, "22222222-2222-4222-8222-222222222202", "confirmed", -3600_000 * 2, { amount_minor: 140000, status: "reported", updated_at: iso(-3600_000 * 1) });
  addBooking(schActive.id, "22222222-2222-4222-8222-222222222205", "confirmed", null, null);

  addBooking(sch1.id, "22222222-2222-4222-8222-222222222201", "confirmed", -3600_000 * 4, { amount_minor: 140000, status: "paid", updated_at: iso(-3600_000 * 4) });
  addBooking(sch1.id, "22222222-2222-4222-8222-222222222202", "confirmed", null, null);
  addBooking(sch1.id, "22222222-2222-4222-8222-222222222203", "confirmed", null, null); // intentionally triggers adaptation warning for knees!

  addBooking(sch2.id, "22222222-2222-4222-8222-222222222205", "confirmed", -3600_000 * 1, { amount_minor: 120000, status: "paid", updated_at: iso(-3600_000 * 1) });
  addBooking(sch2.id, "22222222-2222-4222-8222-222222222203", "confirmed", null, null);

  // Assignment snapshot for Maria
  const a1 = {
    id: "66666666-6666-4666-8666-666666666601",
    organization_id: orgId,
    student_id: "22222222-2222-4222-8222-222222222201",
    class_id: plan2.id,
    class_version: 1,
    title: plan2.title,
    created_at: iso(-86400_000 * 2),
    plan: snapshot(plan2),
    exercises: planExercises(plan2),
  };
  classAssignments.set(a1.id, a1);

  // Knowledge base
  const sourcesSeed = [
    {
      id: "55555555-5555-4555-8555-555555555501",
      title: "Основы диафрагмального дыхания",
      source_type: "markdown",
      student_visible: true,
      created_at: iso(-86400_000 * 12),
      raw_content:
        "Диафрагмальное дыхание (дирга пранаяма) — базовый навык осознанной практики йоги. На вдохе мягко расширяются живот и нижние рёбра, диафрагма опускается вниз, активируя парасимпатическую нервную систему.\n\nРекомендации для новичков: выполняйте 5–10 циклов спокойного дыхания в начале занятия, не задерживайте дыхание и следите за расслаблением плеч, челюсти и шеи. Удлинённый мягкий выдох помогает снизить уровень возбуждения перед сном.",
    },
    {
      id: "55555555-5555-4555-8555-555555555502",
      title: "Безопасная отстройка стоячих асан",
      source_type: "text",
      student_visible: false,
      created_at: iso(-86400_000 * 9),
      raw_content:
        "В позах стоя следите за равномерным распределением веса по трём точкам опоры стопы: основание большого пальца, основание мизинца и центр пятки. Колено согнутой ноги должно оставаться строго над пяткой и не заваливаться внутрь.\n\nПри чувствительных коленях уменьшите глубину сгиба, используйте одеяло или замените позу на мягкую альтернативу из той же группы (например, Тадасана или Врикшасана с опорой у стены).",
    },
    {
      id: "55555555-5555-4555-8555-555555555503",
      title: "Принципы построения 60-минутного класса",
      source_type: "markdown",
      student_visible: false,
      created_at: iso(-86400_000 * 5),
      raw_content:
        "Классическая структура занятия на 60 минут включает пять этапов: центрирование и дыхание (8–10 мин), мягкая суставная разминка и мобилизация позвоночника (10–12 мин), основной силовой или балансовый блок (20–25 мин), компенсация и вытяжение (8–10 мин), финальная шавасана (10 мин).\n\nДля вечерних групп смещайте акцент в сторону длинных выдохов, наклонов сидя и восстанавливающих положений у стены.",
    },
    {
      id: "55555555-5555-4555-8555-555555555504",
      title: "Подготовка к первому занятию в студии",
      source_type: "text",
      student_visible: true,
      created_at: iso(-86400_000 * 2),
      raw_content:
        "Приходите за 10 минут до начала, чтобы спокойно переодеться и познакомиться с преподавателем. Рекомендуется лёгкий приём пищи не позднее чем за 1,5–2 часа до практики.\n\nКоврики, болстеры, блоки и пледы есть в зале. Обязательно предупредите инструктора о недавних травмах, болях в коленях, пояснице или запястьях до начала занятия.",
    },
  ];
  for (const src of sourcesSeed) {
    const obj = {
      id: src.id,
      organization_id: orgId,
      title: src.title,
      source_type: src.source_type,
      status: "indexed",
      created_at: src.created_at,
      indexed_at: src.created_at,
      processing_error: null,
      student_visible: src.student_visible,
      context: null,
      raw_content: src.raw_content,
    };
    knowledgeSources.set(obj.id, obj);
    indexSource(obj, obj.raw_content);
  }

  // Seed one AI request history item
  const matches = searchKnowledge(orgId, "структура 60 минут", 3);
  const reqId = "77777777-7777-4777-8777-777777777701";
  aiRequests.set(reqId, {
    id: reqId,
    organization_id: orgId,
    user_id: ownerId,
    question: "Как построить 60-минутное занятие?",
    created_at: iso(-3600_000 * 18),
    result: {
      answer: matches.map(({ chunk, source }) => `[${source.title}] ${chunk.content}`).join("\n\n"),
      citations: matches.map(({ chunk, source }) => ({
        source_id: source.id,
        title: source.title,
        chunk_id: chunk.id,
        chunk_index: chunk.chunk_index,
        source_type: source.source_type,
        file_url: null,
        indexed_at: source.indexed_at,
      })),
      grounded: matches.length > 0,
      generation_status: "disabled",
    },
  });
}

seed();

// --- Express setup ---
const app = express();
app.disable("x-powered-by");
app.use(express.json({ limit: "5mb" }));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES },
});

app.get("/health", (_req, res) => {
  res.json({ status: "ok", service: "yogaos-api" });
});

// --- Auth & access middleware ---
const api = express.Router();

const dbState = {
  users,
  organizations,
  memberships,
  settingsStore,
  students,
  healthProfiles,
  healthAudit,
  classes,
  classAssignments,
  schedules,
  bookings,
  payments,
  subscriptionPlans,
  crmLeads,
  paymentSchedules,
  knowledgeSources,
  knowledgeChunks,
  aiRequests,
};

function serializePaymentSchedule(ps, role = "owner") {
  const base = Math.max(0, Number(ps.base_amount_minor || 0));
  const discount = Math.min(base, Math.max(0, Number(ps.discount_minor || 0)));
  const net = Math.max(0, base - discount);
  const paid = Math.max(0, Number(ps.paid_amount_minor || 0));
  const debt = Math.max(0, net - paid);
  const debtRatio = net > 0 ? Math.min(1, debt / net) : 0;
  const st = students.get(ps.student_id);
  const resolvedInstructorId =
    ps.instructor_id ||
    (ps.schedule_id ? schedules.get(ps.schedule_id)?.instructor_id : null) ||
    (ps.subscription_plan_id ? subscriptionPlans.get(ps.subscription_plan_id)?.instructor_id : null) ||
    null;
  const insUser = resolvedInstructorId ? users.get(resolvedInstructorId) : null;
  const subPlan = ps.subscription_plan_id ? subscriptionPlans.get(ps.subscription_plan_id) : null;
  const paymentStatus = debt === 0 && net > 0 ? "paid" : paid > 0 ? "partial" : "unpaid";
  return {
    id: ps.id,
    organization_id: ps.organization_id,
    student_id: ps.student_id,
    student_name: st ? studentDisplayName(st, role) : "Ученик",
    schedule_id: ps.schedule_id || null,
    instructor_id: resolvedInstructorId,
    instructor_name: insUser?.full_name || null,
    subscription_plan_id: ps.subscription_plan_id || null,
    subscription_title: subPlan?.title || null,
    title: ps.title,
    base_amount_minor: base,
    discount_minor: discount,
    discount_label: ps.discount_label || null,
    paid_amount_minor: paid,
    net_amount_minor: net,
    debt_minor: debt,
    debt_ratio: Number(debtRatio.toFixed(2)),
    payment_status: paymentStatus,
    due_date: ps.due_date || null,
    installments: Array.isArray(ps.installments) ? ps.installments : [],
    notes: ps.notes || null,
    updated_at: ps.updated_at || new Date().toISOString(),
  };
}

function getTeacherStudentIds(orgId, userId) {
  const schIds = new Set();
  for (const s of schedules.values()) {
    if (s.organization_id === orgId && s.instructor_id === userId) schIds.add(s.id);
  }
  const stIds = new Set();
  for (const b of bookings.values()) {
    if (schIds.has(b.schedule_id) && b.status !== "cancelled") stIds.add(b.student_id);
  }
  return stIds;
}

function getEffectiveTeacherId(req) {
  if (!req.membership || !req.org || !req.user) return null;
  if (req.membership.role === "teacher") return req.user.id;
  if (!ADMIN_ROLES.has(req.membership.role)) return null;
  const raw = req.headers["x-teacher-scope"] || req.query.teacher_id;
  const candidate = raw ? String(raw).trim() : "";
  if (!candidate || !UUID_RE.test(candidate)) return null;
  const mem = getMembership(req.org.id, candidate);
  if (!mem || !STUDIO_ROLES.has(mem.role)) return null;
  return candidate;
}

function ensureDefaultPaymentSchedules() {
  const orgId = "00000000-0000-4000-8000-000000000010";
  if (!organizations.has(orgId)) return;
  const existingForOrg = [...paymentSchedules.values()].filter((p) => p.organization_id === orgId);
  if (existingForOrg.length > 0) return;

  const now = Date.now();
  const iso = (days) => new Date(now + days * 86400_000).toISOString();
  const defaults = [
    {
      id: "88888888-8888-4888-8888-888888888801",
      student_id: "22222222-2222-4222-8222-222222222201", // Мария Волкова — полностью оплачено (зелёный)
      schedule_id: "44444444-4444-4444-8444-444444444401",
      title: "Абонемент «Утро» · 8 занятий",
      base_amount_minor: 960000,
      discount_minor: 96000,
      discount_label: "Скидка постоянного ученика 10%",
      paid_amount_minor: 864000,
      due_date: iso(14),
      installments: [
        { id: "i-1", due_date: iso(-12), amount_minor: 432000, status: "paid", note: "Первая часть внесена картой" },
        { id: "i-2", due_date: iso(2), amount_minor: 432000, status: "paid", note: "Оплата подтверждена" },
      ],
      notes: "Все платежи внесены вовремя. Доступна пролонгация со скидкой 10%.",
    },
    {
      id: "88888888-8888-4888-8888-888888888802",
      student_id: "22222222-2222-4222-8222-222222222202", // Дмитрий Орлов — небольшой долг 25% (жёлтый)
      schedule_id: "44444444-4444-4444-8444-444444444401",
      title: "Абонемент · 4 занятия",
      base_amount_minor: 560000,
      discount_minor: 0,
      discount_label: null,
      paid_amount_minor: 420000,
      due_date: iso(4),
      installments: [
        { id: "i-3", due_date: iso(-5), amount_minor: 420000, status: "paid", note: "Перевод по СБП" },
        { id: "i-4", due_date: iso(4), amount_minor: 140000, status: "pending", note: "Остаток за финальное занятие" },
      ],
      notes: "Обещал перевести остаток 1 400 ₽ на ближайшем занятии.",
    },
    {
      id: "88888888-8888-4888-8888-888888888803",
      student_id: "22222222-2222-4222-8222-222222222203", // Ольга Смирнова — средний долг 55% (оранжевый)
      schedule_id: "44444444-4444-4444-8444-444444444401",
      title: "Абонемент «Мягкая спина» · 6 занятий",
      base_amount_minor: 800000,
      discount_minor: 80000,
      discount_label: "Скидка 10% (индивидуальная программа)",
      paid_amount_minor: 320000,
      due_date: iso(-1),
      installments: [
        { id: "i-5", due_date: iso(-14), amount_minor: 320000, status: "paid", note: "Аванс" },
        { id: "i-6", due_date: iso(-1), amount_minor: 400000, status: "overdue", note: "Просроченный платёж" },
      ],
      notes: "Согласована рассрочка на 2 части. Напомнить перед следующей практикой.",
    },
    {
      id: "88888888-8888-4888-8888-888888888804",
      student_id: "22222222-2222-4222-8222-222222222205", // Наталья Морозова — крупный долг 100% (красный)
      schedule_id: "44444444-4444-4444-8444-444444444402",
      title: "Вечерняя восстанавливающая · 4 занятия",
      base_amount_minor: 480000,
      discount_minor: 0,
      discount_label: null,
      paid_amount_minor: 0,
      due_date: iso(-3),
      installments: [
        { id: "i-7", due_date: iso(-3), amount_minor: 240000, status: "overdue", note: "Первый взнос" },
        { id: "i-8", due_date: iso(11), amount_minor: 240000, status: "pending", note: "Второй взнос" },
      ],
      notes: "Ожидается оплата за новый месяц.",
    },
  ];

  for (const item of defaults) {
    if (students.has(item.student_id)) {
      paymentSchedules.set(item.id, {
        ...item,
        organization_id: orgId,
        updated_at: new Date().toISOString(),
      });
    }
  }
}

function ensureDefaultCrmData() {
  const orgId = "00000000-0000-4000-8000-000000000010";
  if (!organizations.has(orgId)) return;

  const annaId = "00000000-0000-4000-8000-000000000001";
  const elenaId = "00000000-0000-4000-8000-000000000002";
  const nowIso = new Date().toISOString();

  // Keep Анна Петрова's stream consistently in «Тихая студия»
  const annaSch0 = schedules.get("44444444-4444-4444-8444-444444444400");
  if (annaSch0 && annaSch0.instructor_id === annaId && annaSch0.room === "Зал света") {
    annaSch0.room = "Тихая студия";
    annaSch0.room_key = "тихая студия";
  }

  // Ensure at least one individual (1-on-1) session exists in the upcoming schedule
  const indSchId = "44444444-4444-4444-8444-444444444404";
  if (!schedules.has(indSchId) && annaSch0) {
    const indStart = new Date(Date.now() + 2 * 86400_000);
    indStart.setHours(18, 0, 0, 0);
    const indEnd = new Date(indStart.getTime() + 60 * 60_000);
    schedules.set(indSchId, {
      ...annaSch0,
      id: indSchId,
      series_id: null,
      instructor_id: annaId,
      room: "Тихая студия",
      room_key: "тихая студия",
      starts_at: indStart.toISOString(),
      ends_at: indEnd.toISOString(),
      capacity: 1,
      waitlist_enabled: true,
      cancelled_at: null,
      plan: {
        ...annaSch0.plan,
        title: "Индивидуальная практика",
        objective: "Персональная отстройка дыхания и безопасных асан под личные цели ученика.",
      },
    });
  }

  const existingPlans = [...subscriptionPlans.values()].filter((p) => p.organization_id === orgId);
  if (existingPlans.length === 0) {
    const defaultPlans = [
      {
        id: "77777777-7777-4777-8777-777777777701",
        instructor_id: elenaId,
        room: "Зал света",
        title: "Абонемент «Утро» · 8 занятий",
        description: "Мягкая утренняя хатха-йога, суставная разминка и дыхательные практики. Подходит для начинающих и продолжающих.",
        sessions_count: 8,
        duration_days: 30,
        price_minor: 960000,
        is_active: true,
      },
      {
        id: "77777777-7777-4777-8777-777777777702",
        instructor_id: elenaId,
        room: "Зал света",
        title: "Мягкая спина · 6 занятий",
        description: "Фокус на мобильности грудного отдела, снятии напряжения в пояснице и безопасных наклонах с пропсами.",
        sessions_count: 6,
        duration_days: 30,
        price_minor: 800000,
        is_active: true,
      },
      {
        id: "77777777-7777-4777-8777-777777777703",
        instructor_id: annaId,
        room: "Тихая студия",
        title: "Вечерняя восстанавливающая · 4 занятия",
        description: "Спокойная вечерняя практика с болстерами и шавасаной для восстановления нервной системы и качества сна.",
        sessions_count: 4,
        duration_days: 30,
        price_minor: 480000,
        is_active: true,
      },
      {
        id: "77777777-7777-4777-8777-777777777704",
        instructor_id: annaId,
        room: "Тихая студия",
        title: "Индивидуальная программа · 6 занятий",
        description: "Персональные занятия в «Тихой студии» с учётом профиля здоровья, целей практики и домашней последовательности.",
        sessions_count: 6,
        duration_days: 45,
        price_minor: 1440000,
        is_active: true,
      },
    ];
    for (const p of defaultPlans) {
      subscriptionPlans.set(p.id, {
        ...p,
        organization_id: orgId,
        created_at: nowIso,
        updated_at: nowIso,
      });
    }
  }

  // Link existing payment schedules to their trainer stream & subscription plan
  const psMappings = [
    ["88888888-8888-4888-8888-888888888801", elenaId, "77777777-7777-4777-8777-777777777701"],
    ["88888888-8888-4888-8888-888888888802", elenaId, "77777777-7777-4777-8777-777777777701"],
    ["88888888-8888-4888-8888-888888888803", elenaId, "77777777-7777-4777-8777-777777777702"],
    ["88888888-8888-4888-8888-888888888804", annaId, "77777777-7777-4777-8777-777777777703"],
  ];
  for (const [psId, insId, spId] of psMappings) {
    const ps = paymentSchedules.get(psId);
    if (ps) {
      if (!ps.instructor_id && users.has(insId)) ps.instructor_id = insId;
      if (!ps.subscription_plan_id && subscriptionPlans.has(spId)) ps.subscription_plan_id = spId;
    }
  }

  const existingLeads = [...crmLeads.values()].filter((l) => l.organization_id === orgId);
  if (existingLeads.length === 0) {
    const iso = (days) => new Date(Date.now() + days * 86400_000).toISOString();
    const defaultLeads = [
      {
        id: "99999999-9999-4999-8999-999999999901",
        instructor_id: elenaId,
        student_id: null,
        subscription_plan_id: "77777777-7777-4777-8777-777777777701",
        full_name: "Екатерина Новикова",
        contact: "+7 916 555-12-40",
        stage: "trial",
        notes: "Интересуется утренней группой в Зале света, пробное назначено на вторник.",
        next_contact_date: iso(1),
      },
      {
        id: "99999999-9999-4999-8999-999999999902",
        instructor_id: annaId,
        student_id: null,
        subscription_plan_id: "77777777-7777-4777-8777-777777777703",
        full_name: "Сергей Белов",
        contact: "@sergey_belov",
        stage: "new",
        notes: "Запросил расписание вечерних восстанавливающих занятий в Тихой студии.",
        next_contact_date: iso(2),
      },
      {
        id: "99999999-9999-4999-8999-999999999903",
        instructor_id: elenaId,
        student_id: "22222222-2222-4222-8222-222222222203",
        subscription_plan_id: "77777777-7777-4777-8777-777777777702",
        full_name: "Ольга Смирнова",
        contact: "+7 903 111-33-22",
        stage: "active",
        notes: "Продление абонемента «Мягкая спина» после закрытия второго платежа.",
        next_contact_date: iso(0),
      },
    ];
    for (const ld of defaultLeads) {
      crmLeads.set(ld.id, {
        ...ld,
        organization_id: orgId,
        updated_at: nowIso,
      });
    }
  }
}

const SKIP_PERSIST_PATHS = new Set([
  "/auth/login",
  "/auth/refresh",
  "/auth/logout",
  "/ai/transcribe",
  "/max/account/code",
  "/max/webhook",
]);

api.use(async (req, res, next) => {
  await ensureHydratedFromPostgres(dbState);
  ensureDefaultPaymentSchedules();
  ensureDefaultCrmData();
  if (["POST", "PUT", "PATCH", "DELETE"].includes(req.method) && !SKIP_PERSIST_PATHS.has(req.path)) {
    res.on("finish", () => {
      if (res.statusCode >= 200 && res.statusCode < 400) {
        void persistToPostgres(dbState);
      }
    });
  }
  next();
});

function requireAuth(req, res, next) {
  const auth = req.headers.authorization || "";
  if (!auth.startsWith("Bearer ")) {
    return res.status(401).json({ detail: "Not authenticated" });
  }
  const userId = verifyToken(auth.slice(7).trim(), "access");
  if (!userId) return res.status(401).json({ detail: "Invalid or expired token" });
  const user = users.get(userId);
  if (!user || !user.is_active) return res.status(401).json({ detail: "User is inactive or missing" });
  req.user = user;
  return next();
}

function getMembership(orgId, userId) {
  for (const m of memberships.values()) {
    if (m.organization_id === orgId && m.user_id === userId) return m;
  }
  return null;
}

function resolveOrgAccess(req, res, allowedRoles = null, orgIdSource = null) {
  const orgId = orgIdSource || req.query.organization_id || req.params.organization_id;
  if (!orgId || !UUID_RE.test(String(orgId))) {
    res.status(422).json({ detail: "organization_id is required" });
    return null;
  }
  const org = organizations.get(String(orgId));
  const membership = getMembership(String(orgId), req.user.id);
  if (!org || !membership) {
    res.status(403).json({ detail: "Studio access denied" });
    return null;
  }
  if (allowedRoles && !allowedRoles.has(membership.role)) {
    res.status(403).json({ detail: "Insufficient role" });
    return null;
  }
  return { org, membership };
}

function withOrg(allowedRoles = null) {
  return (req, res, next) => {
    const access = resolveOrgAccess(req, res, allowedRoles);
    if (!access) return undefined;
    req.org = access.org;
    req.membership = access.membership;
    return next();
  };
}

function requireHealthAccess(req, res) {
  const { config } = getOrCreateSettings(req.org.id);
  if (!ADMIN_ROLES.has(req.membership.role) && !config.teacher_health_access) {
    res.status(403).json({ detail: "Health access is restricted" });
    return false;
  }
  return true;
}

// --- Auth routes ---
api.post("/auth/register", (req, res) => {
  const email = String(req.body?.email || "").trim().toLowerCase();
  const password = String(req.body?.password || "");
  const fullName = String(req.body?.full_name || "").trim();
  if (!EMAIL_RE.test(email) || password.length < 8 || fullName.length < 2) {
    return res.status(422).json({ detail: "Invalid registration fields" });
  }
  for (const u of users.values()) {
    if (u.email.toLowerCase() === email) {
      return res.status(409).json({ detail: "Email is already registered" });
    }
  }
  const id = crypto.randomUUID();
  users.set(id, { id, email, password_hash: hashPassword(password), full_name: fullName, is_active: true });
  return res.status(201).json(tokenPair(id));
});

api.post("/auth/login", (req, res) => {
  const email = String(req.body?.email || "").trim().toLowerCase();
  const password = String(req.body?.password || "");
  const user = [...users.values()].find((u) => u.email.toLowerCase() === email);
  if (!user || !verifyPassword(password, user.password_hash)) {
    return res.status(401).json({ detail: "Invalid email or password" });
  }
  return res.json(tokenPair(user.id));
});

api.post("/auth/refresh", (req, res) => {
  const refreshToken = String(req.body?.refresh_token || "");
  const userId = verifyToken(refreshToken, "refresh");
  if (!userId) return res.status(401).json({ detail: "Invalid token subject" });
  const user = users.get(userId);
  if (!user || !user.is_active) return res.status(401).json({ detail: "User is inactive or missing" });
  return res.json(tokenPair(user.id));
});

api.post("/auth/firebase", requireFirebaseAuth, async (req, res) => {
  try {
    const decoded = req.firebaseUser;
    const email = String(decoded?.email || "").trim().toLowerCase();
    const uid = String(decoded?.uid || "");
    const fullName = String(decoded?.name || email.split("@")[0] || "Пользователь").trim();
    if (!uid || !EMAIL_RE.test(email)) {
      return res.status(422).json({ detail: "Invalid Firebase profile" });
    }

    const dbUser = await getOrCreateFirebaseUser(uid, email, fullName);
    if (dbUser) {
      users.set(dbUser.id, {
        id: dbUser.id,
        uid: dbUser.uid,
        email: dbUser.email,
        password_hash: dbUser.passwordHash,
        full_name: dbUser.fullName,
        is_active: dbUser.isActive,
      });
      return res.json(tokenPair(dbUser.id));
    }

    return res.status(500).json({ detail: "Failed to create user record" });
  } catch (error) {
    console.error("Firebase sign-in error:", error);
    return res.status(500).json({ detail: "Database query failed. Please try again later." });
  }
});

api.post("/auth/logout", requireAuth, (_req, res) => res.status(204).end());

api.get("/me", requireAuth, (req, res) => {
  const { id, email, full_name, is_active } = req.user;
  res.json({ id, email, full_name, is_active });
});

api.get("/me/organizations", requireAuth, (req, res) => {
  const list = [...memberships.values()]
    .filter((m) => m.user_id === req.user.id && organizations.has(m.organization_id))
    .map((m) => {
      const org = organizations.get(m.organization_id);
      return { organization_id: org.id, name: org.name, slug: org.slug, role: m.role };
    })
    .sort((a, b) => a.name.localeCompare(b.name) || a.organization_id.localeCompare(b.organization_id));
  res.json(list);
});

api.post("/organizations", requireAuth, (req, res) => {
  const name = String(req.body?.name || "").trim();
  const slug = String(req.body?.slug || "").trim();
  if (name.length < 2 || !SLUG_RE.test(slug)) {
    return res.status(422).json({ detail: "Invalid organization fields" });
  }
  for (const org of organizations.values()) {
    if (org.slug === slug) return res.status(409).json({ detail: "Organization slug is already used" });
  }
  const org = { id: crypto.randomUUID(), name, slug, created_at: new Date().toISOString() };
  organizations.set(org.id, org);
  const memId = crypto.randomUUID();
  memberships.set(memId, { id: memId, organization_id: org.id, user_id: req.user.id, role: "owner" });
  getOrCreateSettings(org.id);
  return res.status(201).json(org);
});

api.get("/organizations/:organization_id/members", requireAuth, withOrg(ADMIN_ROLES), (req, res) => {
  const result = [...memberships.values()]
    .filter((m) => m.organization_id === req.org.id)
    .map((m) => {
      const u = users.get(m.user_id);
      return {
        id: m.id,
        role: m.role,
        user: { id: u.id, email: u.email, full_name: u.full_name, is_active: u.is_active },
      };
    });
  res.json(result);
});

api.post("/organizations/:organization_id/teachers", requireAuth, withOrg(ADMIN_ROLES), (req, res) => {
  const fullName = String(req.body?.full_name || "").trim();
  const email = String(req.body?.email || "").trim().toLowerCase();
  const password = String(req.body?.password || "");
  if (fullName.length < 2) return res.status(422).json({ detail: "Invalid full_name" });
  if (!EMAIL_RE.test(email)) return res.status(422).json({ detail: "Invalid email" });
  if (password.length < 6) return res.status(422).json({ detail: "Password must be at least 6 characters" });
  for (const u of users.values()) {
    if (u.email.toLowerCase() === email) {
      return res.status(409).json({ detail: "Email is already registered" });
    }
  }
  const userId = crypto.randomUUID();
  const newUser = {
    id: userId,
    email,
    password_hash: hashPassword(password),
    full_name: fullName,
    is_active: true,
  };
  users.set(userId, newUser);
  const memId = crypto.randomUUID();
  memberships.set(memId, {
    id: memId,
    organization_id: req.org.id,
    user_id: userId,
    role: "teacher",
  });
  return res.status(201).json({
    id: memId,
    role: "teacher",
    user: { id: newUser.id, email: newUser.email, full_name: newUser.full_name, is_active: true },
  });
});

// --- Studio Overview (isolated stream for teachers) ---
api.get("/studio/overview", requireAuth, withOrg(STUDIO_ROLES), (req, res) => {
  const orgId = req.org.id;
  const scopedTeacherId = getEffectiveTeacherId(req);
  const isTeacher = Boolean(scopedTeacherId);
  const nowMs = Date.now();
  const weekAheadMs = nowMs + 7 * 86400_000;
  const teacherStudentIds = scopedTeacherId ? getTeacherStudentIds(orgId, scopedTeacherId) : null;

  const scopedStudents = [...students.values()].filter(
    (s) => s.organization_id === orgId && (!teacherStudentIds || teacherStudentIds.has(s.id)),
  );
  const activeStudents = scopedStudents.filter((s) => s.is_active).length;
  const totalStudents = scopedStudents.length;

  const upcomingSchedules = [...schedules.values()].filter(
    (s) =>
      s.organization_id === orgId &&
      !s.cancelled_at &&
      (!scopedTeacherId || s.instructor_id === scopedTeacherId) &&
      Date.parse(s.ends_at) > nowMs &&
      Date.parse(s.starts_at) <= weekAheadMs,
  );
  const totalPlans = [...classes.values()].filter((c) => c.organization_id === orgId && !c.is_template).length;
  const totalTemplates = [...classes.values()].filter((c) => c.organization_id === orgId && c.is_template).length;
  const indexedSources = [...knowledgeSources.values()].filter((s) => s.organization_id === orgId && s.status === "indexed").length;

  let pendingPayments = 0;
  let waitlistedCount = 0;
  for (const b of bookings.values()) {
    const sch = schedules.get(b.schedule_id);
    if (!sch || sch.organization_id !== orgId || sch.cancelled_at) continue;
    if (scopedTeacherId && sch.instructor_id !== scopedTeacherId) continue;
    if (b.status === "waitlisted") waitlistedCount += 1;
    if (payments.get(b.id)?.status === "reported") pendingPayments += 1;
  }

  let debtTotalMinor = 0;
  let collectedMinor = 0;
  for (const ps of paymentSchedules.values()) {
    if (ps.organization_id !== orgId) continue;
    if (teacherStudentIds && !teacherStudentIds.has(ps.student_id)) continue;
    const ser = serializePaymentSchedule(ps, req.membership.role);
    debtTotalMinor += ser.debt_minor;
    collectedMinor += ser.paid_amount_minor;
  }

  const { config } = getOrCreateSettings(orgId);
  res.json({
    active_students: activeStudents,
    total_students: totalStudents,
    upcoming_classes: upcomingSchedules.length,
    class_plans: totalPlans,
    templates: totalTemplates,
    atlas_count: config.exercises.length,
    indexed_sources: indexedSources,
    pending_payments: pendingPayments,
    waitlisted_count: waitlistedCount,
    timezone: config.timezone,
    debt_total_minor: debtTotalMinor,
    collected_minor: collectedMinor,
    is_isolated_teacher: isTeacher,
  });
});

// --- Students (isolated stream for teachers) ---
api.get("/students", requireAuth, withOrg(STUDIO_ROLES), (req, res) => {
  const limit = Math.min(100, Math.max(1, Number(req.query.limit || 50)));
  const offset = Math.max(0, Number(req.query.offset || 0));
  const isActiveParam = req.query.is_active;
  const scopedTeacherId = getEffectiveTeacherId(req);
  const teacherStudentIds = scopedTeacherId ? getTeacherStudentIds(req.org.id, scopedTeacherId) : null;
  let items = [...students.values()].filter(
    (s) => s.organization_id === req.org.id && (!teacherStudentIds || teacherStudentIds.has(s.id)),
  );
  if (isActiveParam === "true") items = items.filter((s) => s.is_active);
  if (isActiveParam === "false") items = items.filter((s) => !s.is_active);
  items.sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id));
  res.json(items.slice(offset, offset + limit).map((s) => serializeStudent(s, req.membership.role)));
});

api.post("/students", requireAuth, withOrg(ADMIN_ROLES), (req, res) => {
  const fullName = String(req.body?.full_name || "").trim();
  if (fullName.length < 2) return res.status(422).json({ detail: "Invalid full_name" });
  const student = {
    id: crypto.randomUUID(),
    organization_id: req.org.id,
    full_name: fullName,
    email: req.body?.email ? String(req.body.email).trim() : null,
    phone: req.body?.phone ? String(req.body.phone).trim() : null,
    notes: req.body?.notes ? String(req.body.notes) : null,
    is_active: true,
    created_at: new Date().toISOString(),
    anonymized_at: null,
    user_id: null,
  };
  students.set(student.id, student);
  return res.status(201).json(serializeStudent(student, req.membership.role));
});

api.get("/students/:student_id", requireAuth, withOrg(STUDIO_ROLES), (req, res) => {
  const s = students.get(req.params.student_id);
  if (!s || s.organization_id !== req.org.id) return res.status(404).json({ detail: "Student not found" });
  return res.json(serializeStudent(s, req.membership.role));
});

api.patch("/students/:student_id", requireAuth, withOrg(ADMIN_ROLES), (req, res) => {
  const s = students.get(req.params.student_id);
  if (!s || s.organization_id !== req.org.id) return res.status(404).json({ detail: "Student not found" });
  if (s.anonymized_at) return res.status(409).json({ detail: "Student is anonymized" });
  for (const field of ["full_name", "email", "phone", "notes", "is_active"]) {
    if (Object.prototype.hasOwnProperty.call(req.body || {}, field)) {
      if ((field === "full_name" || field === "is_active") && req.body[field] === null) {
        return res.status(422).json({ detail: "This field must not be null" });
      }
      s[field] = req.body[field];
    }
  }
  return res.json(serializeStudent(s, req.membership.role));
});

api.post("/students/:student_id/anonymize", requireAuth, withOrg(ADMIN_ROLES), (req, res) => {
  res.setHeader("Cache-Control", "private, no-store");
  const s = students.get(req.params.student_id);
  if (!s || s.organization_id !== req.org.id) return res.status(404).json({ detail: "Student not found" });
  if (s.anonymized_at) return res.json(serializeStudent(s, req.membership.role));
  const nowIso = new Date().toISOString();
  const accountId = s.user_id;
  s.email = null;
  s.notes = null;
  s.is_active = false;
  s.user_id = null;
  s.anonymized_at = nowIso;
  healthProfiles.delete(s.id);
  for (const [k, inv] of invitations.entries()) {
    if (inv.student_id === s.id) invitations.delete(k);
  }
  const { config } = getOrCreateSettings(req.org.id);
  const catalogMap = new Map(config.exercises.map((e) => [e.id, e]));
  const affectedSchedules = new Set();
  for (const b of bookings.values()) {
    if (b.student_id !== s.id) continue;
    b.confirmed_at = null;
    b.adapted_plan = null;
    const sch = schedules.get(b.schedule_id);
    if (sch && sch.organization_id === req.org.id && sch.starts_at > nowIso && b.status !== "cancelled") {
      if (b.status === "confirmed") affectedSchedules.add(sch);
      b.status = "cancelled";
    }
  }
  for (const sch of affectedSchedules) {
    const available = sch.capacity - scheduleCounts(sch.id).confirmed;
    promoteWaitlist(sch, req.user.id, catalogMap, available);
  }
  for (const a of classAssignments.values()) {
    if (a.student_id === s.id) {
      a.title = "Назначенный план";
      a.plan = {
        ...a.plan,
        title: a.title,
        objective: "",
        blocks: a.plan.blocks.map((b) => ({ ...b, note: "" })),
      };
    }
  }
  if (accountId) {
    maxAccounts.delete(`${req.org.id}:${accountId}`);
    maxLinkCodes.delete(`${req.org.id}:${accountId}`);
    for (const [id, m] of memberships.entries()) {
      if (m.organization_id === req.org.id && m.user_id === accountId && m.role === "student") {
        memberships.delete(id);
      }
    }
  }
  healthAudit.push({
    id: crypto.randomUUID(),
    student_id: s.id,
    actor_id: req.user.id,
    actor_name: req.user.full_name,
    action: "anonymize",
    created_at: nowIso,
  });
  return res.json(serializeStudent(s, req.membership.role));
});

// --- Health ---
api.get("/students/:student_id/health", requireAuth, withOrg(STUDIO_ROLES), (req, res) => {
  res.setHeader("Cache-Control", "private, no-store");
  if (!requireHealthAccess(req, res)) return undefined;
  const s = students.get(req.params.student_id);
  if (!s || s.organization_id !== req.org.id) return res.status(404).json({ detail: "Student not found" });
  const prof = healthProfiles.get(s.id) || null;
  healthAudit.push({
    id: crypto.randomUUID(),
    student_id: s.id,
    actor_id: req.user.id,
    actor_name: req.user.full_name,
    action: "read",
    created_at: new Date().toISOString(),
  });
  const { config } = getOrCreateSettings(req.org.id);
  return res.json({
    can_edit: ADMIN_ROLES.has(req.membership.role),
    profile: prof ? { ...prof.details, version: prof.version, consent_recorded_at: prof.consent_recorded_at, consent_version: prof.consent_version, updated_at: prof.updated_at } : null,
    exercises: config.exercises,
  });
});

api.put("/students/:student_id/health", requireAuth, withOrg(ADMIN_ROLES), (req, res) => {
  res.setHeader("Cache-Control", "private, no-store");
  const s = students.get(req.params.student_id);
  if (!s || s.organization_id !== req.org.id) return res.status(404).json({ detail: "Student not found" });
  if (s.anonymized_at) return res.status(409).json({ detail: "Student is anonymized" });
  if (req.body?.consent !== true) return res.status(422).json({ detail: "Consent is required" });
  const existing = healthProfiles.get(s.id) || null;
  if ((existing?.version || null) !== (req.body?.version || null)) {
    return res.status(409).json({ detail: "Health profile changed" });
  }
  const nowIso = new Date().toISOString();
  const details = {
    conditions: Array.isArray(req.body.conditions) ? req.body.conditions.map(String).filter(Boolean) : [],
    review_level: ["pending", "standard", "adapted", "hold"].includes(req.body.review_level) ? req.body.review_level : "pending",
    max_intensity: ["low", "moderate", "high"].includes(req.body.max_intensity) ? req.body.max_intensity : "low",
    blocked_tags: Array.isArray(req.body.blocked_tags)
      ? [...new Set(req.body.blocked_tags.map((t) => String(t).trim().toLowerCase()).filter(Boolean))]
      : [],
  };
  const saved = {
    version: crypto.randomUUID(),
    consent_recorded_at: existing?.consent_recorded_at || nowIso,
    consent_version: "v1",
    updated_at: nowIso,
    details,
  };
  healthProfiles.set(s.id, saved);
  healthAudit.push({
    id: crypto.randomUUID(),
    student_id: s.id,
    actor_id: req.user.id,
    actor_name: req.user.full_name,
    action: "update",
    created_at: nowIso,
  });
  return res.json({ ...details, version: saved.version, consent_recorded_at: saved.consent_recorded_at, consent_version: saved.consent_version, updated_at: saved.updated_at });
});

api.delete("/students/:student_id/health", requireAuth, withOrg(ADMIN_ROLES), (req, res) => {
  const s = students.get(req.params.student_id);
  if (!s || s.organization_id !== req.org.id) return res.status(404).json({ detail: "Student not found" });
  const existing = healthProfiles.get(s.id);
  if (!existing) return res.status(204).end();
  if (req.query.version && existing.version !== req.query.version) {
    return res.status(409).json({ detail: "Health profile changed" });
  }
  healthProfiles.delete(s.id);
  healthAudit.push({
    id: crypto.randomUUID(),
    student_id: s.id,
    actor_id: req.user.id,
    actor_name: req.user.full_name,
    action: "withdraw",
    created_at: new Date().toISOString(),
  });
  return res.status(204).end();
});

api.post("/students/:student_id/health/check", requireAuth, withOrg(STUDIO_ROLES), (req, res) => {
  res.setHeader("Cache-Control", "private, no-store");
  if (!requireHealthAccess(req, res)) return undefined;
  const s = students.get(req.params.student_id);
  if (!s || s.organization_id !== req.org.id) return res.status(404).json({ detail: "Student not found" });
  const ids = Array.isArray(req.body?.exercise_ids) ? req.body.exercise_ids : [];
  if (!ids.length) return res.status(422).json({ detail: "exercise_ids is required" });
  const { config } = getOrCreateSettings(req.org.id);
  const catalogMap = new Map(config.exercises.map((e) => [e.id, e]));
  healthAudit.push({
    id: crypto.randomUUID(),
    student_id: s.id,
    actor_id: req.user.id,
    actor_name: req.user.full_name,
    action: "check",
    created_at: new Date().toISOString(),
  });
  return res.json(checkPractice(s, healthProfiles.get(s.id) || null, catalogMap, ids));
});

api.get("/students/:student_id/health/audit", requireAuth, withOrg(ADMIN_ROLES), (req, res) => {
  const s = students.get(req.params.student_id);
  if (!s || s.organization_id !== req.org.id) return res.status(404).json({ detail: "Student not found" });
  const entries = healthAudit
    .filter((e) => e.student_id === s.id)
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .slice(0, 50)
    .map(({ id, actor_id, actor_name, action, created_at }) => ({ id, actor_id, actor_name, action, created_at }));
  return res.json(entries);
});

// --- Studio settings ---
api.get("/studio/settings", requireAuth, withOrg(ADMIN_ROLES), (req, res) => {
  const rec = getOrCreateSettings(req.org.id);
  res.json({ version: rec.version, config: rec.config, month: currentMonthIso(), usage: rec.usage });
});

api.put("/studio/settings", requireAuth, withOrg(ADMIN_ROLES), (req, res) => {
  const rec = getOrCreateSettings(req.org.id);
  if (Number(req.body?.version) !== rec.version) {
    return res.status(409).json({ detail: "Studio settings changed" });
  }
  const cfg = req.body?.config || {};
  if (cfg.timezone && !isValidTimezone(cfg.timezone)) {
    return res.status(422).json({ detail: "Choose a valid IANA timezone" });
  }
  if (cfg.search_backend === "faiss") {
    return res.status(422).json({ detail: "FAISS is unavailable" });
  }
  rec.config = { ...rec.config, ...cfg };
  rec.version += 1;
  return res.json({ version: rec.version, config: rec.config, month: currentMonthIso(), usage: rec.usage });
});

api.get("/studio/ai-models", requireAuth, withOrg(ADMIN_ROLES), (_req, res) => {
  res.setHeader("Cache-Control", "private, no-store");
  res.json({
    ollama_available: false,
    models: [],
    faiss_available: false,
    embedding_model: "bge-m3",
  });
});

// --- Invitations ---
api.post("/studio/invitations", requireAuth, withOrg(ADMIN_ROLES), (req, res) => {
  res.setHeader("Cache-Control", "private, no-store");
  const email = String(req.body?.email || "").trim().toLowerCase();
  const role = req.body?.role;
  const studentId = req.body?.student_id || null;
  if (!EMAIL_RE.test(email) || !["student", "teacher", "admin"].includes(role)) {
    return res.status(422).json({ detail: "Invalid invitation" });
  }
  if (role !== "student" && req.membership.role !== "owner") {
    return res.status(403).json({ detail: "Only the owner can invite staff" });
  }
  if ((role === "student") !== Boolean(studentId)) {
    return res.status(422).json({ detail: "Student invitations must specify a student card" });
  }
  if (studentId) {
    const s = students.get(studentId);
    if (!s || s.organization_id !== req.org.id) return res.status(404).json({ detail: "Student not found" });
    if (s.anonymized_at) return res.status(409).json({ detail: "Student is anonymized" });
    if (!s.is_active || s.user_id) return res.status(409).json({ detail: "Student account cannot be linked" });
    if (s.email && s.email.toLowerCase() !== email) {
      return res.status(409).json({ detail: "Invitation email differs from student card" });
    }
    for (const [k, inv] of invitations.entries()) {
      if (inv.student_id === s.id) invitations.delete(k);
    }
  }
  const code = crypto.randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + 2 * 86400_000).toISOString();
  invitations.set(sha256Hex(code), {
    organization_id: req.org.id,
    email,
    role,
    student_id: studentId,
    expires_at: expiresAt,
  });
  return res.status(201).json({ code, expires_at: expiresAt });
});

api.post("/studio/invitations/accept", requireAuth, (req, res) => {
  res.setHeader("Cache-Control", "private, no-store");
  const code = String(req.body?.code || "").trim();
  const key = sha256Hex(code);
  const inv = invitations.get(key);
  if (!inv || inv.expires_at <= new Date().toISOString() || inv.email !== req.user.email.toLowerCase()) {
    return res.status(404).json({ detail: "Invitation is unavailable" });
  }
  if (getMembership(inv.organization_id, req.user.id)) {
    return res.status(409).json({ detail: "Account already belongs to this studio" });
  }
  if (inv.student_id) {
    const s = students.get(inv.student_id);
    if (!s || !s.is_active || s.user_id || s.anonymized_at) {
      return res.status(409).json({ detail: "Student account cannot be linked" });
    }
    s.user_id = req.user.id;
  }
  const memId = crypto.randomUUID();
  memberships.set(memId, { id: memId, organization_id: inv.organization_id, user_id: req.user.id, role: inv.role });
  invitations.delete(key);
  const org = organizations.get(inv.organization_id);
  return res.json({ organization_id: org.id, name: org.name, slug: org.slug, role: inv.role });
});

// --- Atlas (asanas) ---
function atlasDetailResponse(exercise, config, version) {
  const alternatives = config.exercises.filter(
    (item) => item.id !== exercise.id && item.group === exercise.group && item.kind === exercise.kind,
  );
  return { exercise, alternatives, version };
}

api.get("/asanas", requireAuth, withOrg(STUDIO_ROLES), (req, res) => {
  const rec = getOrCreateSettings(req.org.id);
  const q = String(req.query.q || "").trim().toLowerCase();
  const kind = req.query.kind || null;
  const level = req.query.level || null;
  const offset = Math.max(0, Number(req.query.offset || 0));
  const limit = Math.min(200, Math.max(1, Number(req.query.limit || 50)));
  const items = rec.config.exercises
    .filter((item) => {
      if (kind && item.kind !== kind) return false;
      if (level && item.level !== level) return false;
      if (!q) return true;
      return [item.title, item.english_name, item.sanskrit_name, item.group, ...(item.tags || [])].some((v) =>
        String(v || "").toLowerCase().includes(q),
      );
    })
    .sort((a, b) => a.title.localeCompare(b.title) || a.id.localeCompare(b.id));
  res.json({ items: items.slice(offset, offset + limit), total: items.length, version: rec.version });
});

api.get("/asanas/:exercise_id", requireAuth, withOrg(STUDIO_ROLES), (req, res) => {
  const rec = getOrCreateSettings(req.org.id);
  const ex = rec.config.exercises.find((i) => i.id === req.params.exercise_id);
  if (!ex) return res.status(404).json({ detail: "Exercise not found" });
  return res.json(atlasDetailResponse(ex, rec.config, rec.version));
});

function saveExercise(req, res, exerciseId) {
  const rec = getOrCreateSettings(req.org.id);
  if (Number(req.body?.version) !== rec.version) {
    return res.status(409).json({ detail: "Studio settings changed" });
  }
  const item = req.body?.exercise;
  if (!item || !item.id || !item.title || !item.group || !Array.isArray(item.tags) || !item.tags.length) {
    return res.status(422).json({ detail: "Invalid exercise" });
  }
  const map = new Map(rec.config.exercises.map((e) => [e.id, e]));
  if (exerciseId === null) {
    if (map.has(item.id)) return res.status(409).json({ detail: "Exercise already exists" });
    if (map.size >= 200) return res.status(422).json({ detail: "Atlas is full" });
  } else {
    if (!map.has(exerciseId)) return res.status(404).json({ detail: "Exercise not found" });
    if (item.id !== exerciseId) return res.status(422).json({ detail: "Exercise identifier cannot change" });
  }
  map.set(item.id, {
    ...item,
    group: String(item.group).trim().toLowerCase(),
    tags: item.tags.map((t) => String(t).trim().toLowerCase()).filter(Boolean),
    english_name: item.english_name || "",
    sanskrit_name: item.sanskrit_name || "",
    technique: item.technique || "",
    props: Array.isArray(item.props) ? item.props : [],
  });
  rec.config.exercises = [...map.values()];
  rec.version += 1;
  return res.status(exerciseId === null ? 201 : 200).json(atlasDetailResponse(map.get(item.id), rec.config, rec.version));
}

api.post("/asanas", requireAuth, withOrg(ADMIN_ROLES), (req, res) => saveExercise(req, res, null));
api.put("/asanas/:exercise_id", requireAuth, withOrg(ADMIN_ROLES), (req, res) => saveExercise(req, res, req.params.exercise_id));

api.delete("/asanas/:exercise_id", requireAuth, withOrg(ADMIN_ROLES), (req, res) => {
  const rec = getOrCreateSettings(req.org.id);
  if (Number(req.query.version) !== rec.version) {
    return res.status(409).json({ detail: "Studio settings changed" });
  }
  const next = rec.config.exercises.filter((i) => i.id !== req.params.exercise_id);
  if (next.length === rec.config.exercises.length) return res.status(404).json({ detail: "Exercise not found" });
  rec.config.exercises = next;
  rec.version += 1;
  return res.status(204).end();
});

// --- Classes & assignments ---
function classSummary(c) {
  return {
    id: c.id,
    title: c.title,
    objective: c.objective,
    target_minutes: c.target_minutes,
    block_count: c.blocks.length,
    is_template: c.is_template,
    version: c.version,
    updated_at: c.updated_at,
  };
}

api.get("/classes", requireAuth, withOrg(STUDIO_ROLES), (req, res) => {
  const offset = Math.max(0, Number(req.query.offset || 0));
  const limit = Math.min(50, Math.max(1, Number(req.query.limit || 50)));
  const isTpl = req.query.is_template;
  let items = [...classes.values()].filter((c) => c.organization_id === req.org.id);
  if (isTpl === "true") items = items.filter((c) => c.is_template);
  if (isTpl === "false") items = items.filter((c) => !c.is_template);
  items.sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  res.json({ items: items.slice(offset, offset + limit).map(classSummary), has_more: items.length > offset + limit });
});

api.post("/classes", requireAuth, withOrg(STUDIO_ROLES), (req, res) => {
  const blocks = Array.isArray(req.body?.blocks) ? req.body.blocks : [];
  const { config } = getOrCreateSettings(req.org.id);
  const catalogIds = new Set(config.exercises.map((e) => e.id));
  if (blocks.some((b) => !catalogIds.has(b.exercise_id))) {
    return res.status(422).json({ detail: "Exercise is unavailable in this studio" });
  }
  const nowIso = new Date().toISOString();
  const plan = {
    id: crypto.randomUUID(),
    organization_id: req.org.id,
    title: String(req.body?.title || "").trim(),
    objective: String(req.body?.objective || ""),
    target_minutes: Number(req.body?.target_minutes || 60),
    is_template: Boolean(req.body?.is_template),
    version: 1,
    updated_at: nowIso,
    blocks,
  };
  classes.set(plan.id, plan);
  return res.status(201).json(plan);
});

api.get("/classes/:class_id", requireAuth, withOrg(STUDIO_ROLES), (req, res) => {
  const plan = classes.get(req.params.class_id);
  if (!plan || plan.organization_id !== req.org.id) return res.status(404).json({ detail: "Class plan not found" });
  return res.json(plan);
});

api.put("/classes/:class_id", requireAuth, withOrg(STUDIO_ROLES), (req, res) => {
  const plan = classes.get(req.params.class_id);
  if (!plan || plan.organization_id !== req.org.id) return res.status(404).json({ detail: "Class plan not found" });
  if (Number(req.body?.version) !== plan.version) return res.status(409).json({ detail: "Class plan changed" });
  const blocks = Array.isArray(req.body?.blocks) ? req.body.blocks : [];
  const { config } = getOrCreateSettings(req.org.id);
  const catalogIds = new Set(config.exercises.map((e) => e.id));
  if (blocks.some((b) => !catalogIds.has(b.exercise_id))) {
    return res.status(422).json({ detail: "Exercise is unavailable in this studio" });
  }
  plan.title = String(req.body.title || plan.title).trim();
  plan.objective = String(req.body.objective ?? plan.objective);
  plan.target_minutes = Number(req.body.target_minutes || plan.target_minutes);
  plan.is_template = Boolean(req.body.is_template);
  plan.blocks = blocks;
  plan.version += 1;
  plan.updated_at = new Date().toISOString();
  return res.json(plan);
});

// Smart sequence draft endpoints
api.post("/classes/generate-draft", requireAuth, withOrg(STUDIO_ROLES), (req, res) => {
  const blocks = buildSmartDraft(req.org.id, req.body || {});
  if (!blocks.length) return res.status(422).json({ detail: "No atlas exercises for this level" });
  return res.json({ blocks });
});

api.post("/classes/:class_id/generate-draft", requireAuth, withOrg(STUDIO_ROLES), (req, res) => {
  const plan = classes.get(req.params.class_id);
  if (!plan || plan.organization_id !== req.org.id) return res.status(404).json({ detail: "Class plan not found" });
  const blocks = buildSmartDraft(req.org.id, {
    target_minutes: req.body?.target_minutes || plan.target_minutes,
    level: req.body?.level || "beginner",
    objective: req.body?.objective || plan.objective,
  });
  if (!blocks.length) return res.status(422).json({ detail: "No atlas exercises for this level" });
  return res.json({ blocks });
});

api.get("/classes/:class_id/export", requireAuth, withOrg(STUDIO_ROLES), (req, res) => {
  const plan = classes.get(req.params.class_id);
  if (!plan || plan.organization_id !== req.org.id) return res.status(404).json({ detail: "Class plan not found" });
  if (req.query.version && Number(req.query.version) !== plan.version) {
    return res.status(409).json({ detail: "Class plan changed" });
  }
  const { config } = getOrCreateSettings(req.org.id);
  const exercisesMap = new Map(config.exercises.map((e) => [e.id, e]));
  res.setHeader("Content-Type", "text/plain; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="class-${plan.id.slice(0, 8)}.txt"`);
  return res.send(formatPlanExport(plan, exercisesMap));
});

function assessClassPlan(plan, student, orgId, actorId) {
  const { config } = getOrCreateSettings(orgId);
  const catalogMap = new Map(config.exercises.map((e) => [e.id, e]));
  const profile = healthProfiles.get(student.id) || null;
  healthAudit.push({
    id: crypto.randomUUID(),
    student_id: student.id,
    actor_id: actorId,
    actor_name: users.get(actorId)?.full_name || null,
    action: "class_check",
    created_at: new Date().toISOString(),
  });
  const results = new Map(
    checkPractice(student, profile, catalogMap, plan.blocks.map((b) => b.exercise_id)).map((r) => [r.id, r]),
  );
  return plan.blocks.map((b) => {
    const r = results.get(b.exercise_id);
    return {
      block_id: b.id,
      exercise_id: b.exercise_id,
      status: r.status,
      reasons: r.reasons,
      alternatives: r.alternatives,
    };
  });
}

api.post("/classes/:class_id/safety-check", requireAuth, withOrg(STUDIO_ROLES), (req, res) => {
  res.setHeader("Cache-Control", "private, no-store");
  if (!requireHealthAccess(req, res)) return undefined;
  const plan = classes.get(req.params.class_id);
  if (!plan || plan.organization_id !== req.org.id) return res.status(404).json({ detail: "Class plan not found" });
  if (Number(req.body?.version) !== plan.version) return res.status(409).json({ detail: "Class plan changed" });
  if (!plan.blocks.length) return res.status(422).json({ detail: "Class plan is empty" });
  const s = students.get(req.body?.student_id);
  if (!s || s.organization_id !== req.org.id) return res.status(404).json({ detail: "Student not found" });
  return res.json(assessClassPlan(plan, s, req.org.id, req.user.id));
});

api.post("/classes/:class_id/assignments", requireAuth, withOrg(ADMIN_ROLES), (req, res) => {
  res.setHeader("Cache-Control", "private, no-store");
  const plan = classes.get(req.params.class_id);
  if (!plan || plan.organization_id !== req.org.id) return res.status(404).json({ detail: "Class plan not found" });
  if (Number(req.body?.version) !== plan.version) return res.status(409).json({ detail: "Class plan changed" });
  if (plan.is_template) return res.status(422).json({ detail: "Copy the template into a class plan first" });
  if (!plan.blocks.length) return res.status(422).json({ detail: "Class plan is empty" });
  const s = students.get(req.body?.student_id);
  if (!s || s.organization_id !== req.org.id) return res.status(404).json({ detail: "Student not found" });
  const checks = assessClassPlan(plan, s, req.org.id, req.user.id);
  if (checks.some((c) => c.status === "blocked")) {
    return res.status(409).json({ detail: "Class assignment blocked", checks });
  }
  const { config } = getOrCreateSettings(req.org.id);
  const catalogMap = new Map(config.exercises.map((e) => [e.id, e]));
  const assignment = {
    id: crypto.randomUUID(),
    organization_id: req.org.id,
    student_id: s.id,
    class_id: plan.id,
    class_version: plan.version,
    title: plan.title,
    created_at: new Date().toISOString(),
    plan: {
      title: plan.title,
      objective: plan.objective,
      target_minutes: plan.target_minutes,
      is_template: false,
      blocks: plan.blocks,
    },
    exercises: [...new Set(plan.blocks.map((b) => b.exercise_id))].map((id) => catalogMap.get(id)).filter(Boolean),
  };
  classAssignments.set(assignment.id, assignment);
  return res.status(201).json(assignment);
});

api.get("/students/:student_id/class-assignments", requireAuth, withOrg(STUDIO_ROLES), (req, res) => {
  const s = students.get(req.params.student_id);
  if (!s || s.organization_id !== req.org.id) return res.status(404).json({ detail: "Student not found" });
  const offset = Math.max(0, Number(req.query.offset || 0));
  const limit = Math.min(50, Math.max(1, Number(req.query.limit || 20)));
  const items = [...classAssignments.values()]
    .filter((a) => a.student_id === s.id && a.organization_id === req.org.id)
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .map(({ id, class_id, class_version, title, created_at }) => ({ id, class_id, class_version, title, created_at }));
  return res.json({ items: items.slice(offset, offset + limit), has_more: items.length > offset + limit });
});

api.get("/students/:student_id/class-assignments/:assignment_id", requireAuth, withOrg(STUDIO_ROLES), (req, res) => {
  const a = classAssignments.get(req.params.assignment_id);
  if (!a || a.student_id !== req.params.student_id || a.organization_id !== req.org.id) {
    return res.status(404).json({ detail: "Assignment not found" });
  }
  return res.json(a);
});

api.get("/students/:student_id/class-assignments/:assignment_id/export", requireAuth, withOrg(STUDIO_ROLES), (req, res) => {
  const a = classAssignments.get(req.params.assignment_id);
  if (!a || a.student_id !== req.params.student_id || a.organization_id !== req.org.id) {
    return res.status(404).json({ detail: "Assignment not found" });
  }
  const map = new Map(a.exercises.map((e) => [e.id, e]));
  res.setHeader("Content-Type", "text/plain; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="assignment-${a.id.slice(0, 8)}.txt"`);
  return res.send(formatPlanExport(a.plan, map));
});

// --- Schedule & bookings ---
api.get("/schedules", requireAuth, withOrg(STUDIO_ROLES), (req, res) => {
  const { config } = getOrCreateSettings(req.org.id);
  const tz = config.timezone;
  const start = req.query.start ? String(req.query.start) : dateOnlyInZone(new Date(), tz);
  const days = Math.min(31, Math.max(1, Number(req.query.days || 7)));
  const limit = Math.min(50, Math.max(1, Number(req.query.limit || 30)));
  const offset = Math.max(0, Number(req.query.offset || 0));
  const end = addDaysToDateStr(start, days);
  const firstUtc = zonedNaiveToUtc(`${start}T00:00:00`, tz);
  const lastUtc = zonedNaiveToUtc(`${end}T00:00:00`, tz);
  const scopedTeacherId = getEffectiveTeacherId(req);
  const items = [...schedules.values()]
    .filter((s) => {
      if (s.organization_id !== req.org.id) return false;
      if (scopedTeacherId && s.instructor_id !== scopedTeacherId) return false;
      const t = Date.parse(s.starts_at);
      return (!firstUtc || t >= firstUtc.getTime()) && (!lastUtc || t < lastUtc.getTime());
    })
    .sort((a, b) => a.starts_at.localeCompare(b.starts_at) || a.id.localeCompare(b.id));
  res.json({
    timezone: tz,
    start,
    end,
    items: items.slice(offset, offset + limit).map((s) => serializeSchedule(s, false)),
    has_more: items.length > offset + limit,
  });
});

api.get("/schedules/instructors", requireAuth, withOrg(ADMIN_ROLES), (req, res) => {
  const seen = new Set();
  const list = [];
  for (const m of memberships.values()) {
    if (m.organization_id !== req.org.id || !STUDIO_ROLES.has(m.role) || seen.has(m.user_id)) continue;
    const u = users.get(m.user_id);
    if (!u || !u.is_active) continue;
    seen.add(m.user_id);
    list.push({ id: u.id, full_name: u.full_name });
  }
  list.sort((a, b) => a.full_name.localeCompare(b.full_name));
  res.json(list);
});

api.post("/schedules", requireAuth, withOrg(ADMIN_ROLES), (req, res) => {
  const body = req.body || {};
  const { config } = getOrCreateSettings(req.org.id);
  if (body.timezone !== config.timezone) return res.status(409).json({ detail: "Studio timezone changed" });
  const plan = classes.get(body.class_id);
  if (!plan || plan.organization_id !== req.org.id) return res.status(404).json({ detail: "Class plan not found" });
  if (Number(body.class_version) !== plan.version) return res.status(409).json({ detail: "Class plan changed" });
  if (plan.is_template || !plan.blocks.length) return res.status(422).json({ detail: "Choose a saved class plan with blocks" });
  const instructorMem = getMembership(req.org.id, body.instructor_id);
  const instructor = users.get(body.instructor_id);
  if (!instructorMem || !STUDIO_ROLES.has(instructorMem.role) || !instructor) {
    return res.status(422).json({ detail: "Instructor is unavailable in this studio" });
  }
  const occurrences = Math.min(12, Math.max(1, Number(body.occurrences || 1)));
  const startsUtc = zonedNaiveToUtc(body.starts_at, config.timezone);
  const endsUtc = zonedNaiveToUtc(body.ends_at, config.timezone);
  if (!startsUtc || !endsUtc) return res.status(422).json({ detail: "Local time is ambiguous or does not exist" });
  if (startsUtc.getTime() <= Date.now() || endsUtc.getTime() <= startsUtc.getTime() || endsUtc.getTime() - startsUtc.getTime() > 12 * 3600_000) {
    return res.status(422).json({ detail: "Schedule must be in the future and at most twelve hours" });
  }
  const minDurationMs = plan.blocks.reduce((sum, b) => sum + Number(b.minutes || 0), 0) * 60_000;
  if (endsUtc.getTime() - startsUtc.getTime() < minDurationMs) {
    return res.status(422).json({ detail: "Schedule is shorter than its class plan" });
  }
  const room = String(body.room || "").trim();
  const roomKey = room.toLowerCase().replace(/\s+/g, " ");
  const catalogMap = new Map(config.exercises.map((e) => [e.id, e]));
  const exercises = [...new Set(plan.blocks.map((b) => b.exercise_id))].map((id) => catalogMap.get(id)).filter(Boolean);
  const firstId = body.id && UUID_RE.test(body.id) ? body.id : crypto.randomUUID();
  const seriesId = occurrences > 1 ? firstId : null;
  const created = [];
  for (let w = 0; w < occurrences; w += 1) {
    const firstMs = startsUtc.getTime() + w * 7 * 86400_000;
    const lastMs = endsUtc.getTime() + w * 7 * 86400_000;
    const overlap = [...schedules.values()].some(
      (s) =>
        s.organization_id === req.org.id &&
        !s.cancelled_at &&
        Date.parse(s.starts_at) < lastMs &&
        Date.parse(s.ends_at) > firstMs &&
        (s.room_key === roomKey || s.instructor_id === body.instructor_id),
    );
    if (overlap) return res.status(409).json({ detail: "Instructor or room already booked" });
    created.push({
      id: w === 0 ? firstId : crypto.randomUUID(),
      series_id: seriesId,
      organization_id: req.org.id,
      class_id: plan.id,
      class_version: plan.version,
      instructor_id: instructor.id,
      instructor_name: instructor.full_name,
      room,
      room_key: roomKey,
      timezone: config.timezone,
      starts_at: new Date(firstMs).toISOString(),
      ends_at: new Date(lastMs).toISOString(),
      capacity: Math.min(100, Math.max(1, Number(body.capacity || 10))),
      waitlist_enabled: body.waitlist_enabled !== false,
      cancelled_at: null,
      plan: { title: plan.title, objective: plan.objective, target_minutes: plan.target_minutes, is_template: false, blocks: plan.blocks },
      exercises,
    });
  }
  created.forEach((s) => schedules.set(s.id, s));
  return res.status(201).json(serializeSchedule(created[0], false));
});

api.get("/schedules/:schedule_id", requireAuth, withOrg(STUDIO_ROLES), (req, res) => {
  const s = schedules.get(req.params.schedule_id);
  if (!s || s.organization_id !== req.org.id) return res.status(404).json({ detail: "Schedule not found" });
  const scopedTeacherId = getEffectiveTeacherId(req);
  if (scopedTeacherId && s.instructor_id !== scopedTeacherId) {
    return res.status(403).json({ detail: "Schedule access is restricted" });
  }
  return res.json(serializeSchedule(s, true));
});

api.post("/schedules/:schedule_id/cancel", requireAuth, withOrg(ADMIN_ROLES), (req, res) => {
  const s = schedules.get(req.params.schedule_id);
  if (!s || s.organization_id !== req.org.id) return res.status(404).json({ detail: "Schedule not found" });
  const futureSeries = req.query.future_series === "true";
  const nowIso = new Date().toISOString();
  const targets =
    futureSeries && s.series_id
      ? [...schedules.values()].filter(
          (item) => item.organization_id === req.org.id && item.series_id === s.series_id && !item.cancelled_at && item.starts_at >= s.starts_at && item.starts_at > nowIso,
        )
      : s.cancelled_at
        ? []
        : [s];
  for (const item of targets) {
    if (!futureSeries && item.starts_at <= nowIso) {
      return res.status(409).json({ detail: "Schedule is closed for booking changes" });
    }
    item.cancelled_at = nowIso;
    for (const b of bookings.values()) {
      if (b.schedule_id === item.id) {
        b.status = "cancelled";
        b.confirmed_at = null;
      }
    }
  }
  return res.json(serializeSchedule(s, false));
});

api.get("/schedules/:schedule_id/bookings", requireAuth, withOrg(STUDIO_ROLES), (req, res) => {
  res.setHeader("Cache-Control", "private, no-store");
  const s = schedules.get(req.params.schedule_id);
  if (!s || s.organization_id !== req.org.id) return res.status(404).json({ detail: "Schedule not found" });
  const scopedTeacherId = getEffectiveTeacherId(req);
  if (scopedTeacherId && s.instructor_id !== scopedTeacherId) {
    return res.status(403).json({ detail: "Roster access is restricted" });
  }
  const order = { confirmed: 0, waitlisted: 1, cancelled: 2 };
  const list = [...bookings.values()]
    .filter((b) => b.schedule_id === s.id)
    .sort((a, b) => order[a.status] - order[b.status] || a.requested_at.localeCompare(b.requested_at) || a.id.localeCompare(b.id));
  let waitPos = 0;
  const offset = Math.max(0, Number(req.query.offset || 0));
  const limit = Math.min(50, Math.max(1, Number(req.query.limit || 30)));
  const mapped = list.map((b) => {
    const st = students.get(b.student_id);
    const pos = b.status === "waitlisted" ? (waitPos += 1) : null;
    const ps = [...paymentSchedules.values()].find(
      (item) => item.organization_id === req.org.id && item.student_id === b.student_id && (!item.schedule_id || item.schedule_id === s.id),
    ) || [...paymentSchedules.values()].find(
      (item) => item.organization_id === req.org.id && item.student_id === b.student_id,
    );
    return {
      id: b.id,
      student_id: b.student_id,
      student_name: st ? studentDisplayName(st, req.membership.role) : "Ученик",
      status: b.status,
      attendance: b.attendance,
      requested_at: b.requested_at,
      position: pos,
      confirmed_at: b.confirmed_at,
      payment: ADMIN_ROLES.has(req.membership.role) ? payments.get(b.id) || null : null,
      payment_schedule: ps ? serializePaymentSchedule(ps, req.membership.role) : null,
    };
  });
  return res.json({ items: mapped.slice(offset, offset + limit), has_more: mapped.length > offset + limit });
});

api.post("/schedules/:schedule_id/book", requireAuth, withOrg(ADMIN_ROLES), (req, res) => {
  res.setHeader("Cache-Control", "private, no-store");
  const sch = schedules.get(req.params.schedule_id);
  if (!sch || sch.organization_id !== req.org.id) return res.status(404).json({ detail: "Schedule not found" });
  const st = students.get(req.body?.student_id);
  if (!st || st.organization_id !== req.org.id) return res.status(404).json({ detail: "Student not found" });
  const existing = [...bookings.values()].find((b) => b.schedule_id === sch.id && b.student_id === st.id);
  if (existing && existing.status !== "cancelled") {
    return res.json({
      id: existing.id,
      student_id: st.id,
      student_name: st.full_name,
      status: existing.status,
      attendance: existing.attendance,
      requested_at: existing.requested_at,
      position: null,
      confirmed_at: existing.confirmed_at,
      payment: payments.get(existing.id) || null,
    });
  }
  const nowIso = new Date().toISOString();
  if (sch.cancelled_at || sch.starts_at <= nowIso) {
    return res.status(409).json({ detail: "Schedule is closed for booking changes" });
  }
  const { config } = getOrCreateSettings(req.org.id);
  const catalogMap = new Map(config.exercises.map((e) => [e.id, e]));
  const frozenMap = new Map(sch.exercises.map((e) => [e.id, e]));
  const prof = healthProfiles.get(st.id) || null;
  const blocked = [...checkPractice(st, prof, catalogMap, sch.exercises.map((e) => e.id)), ...checkPractice(st, prof, frozenMap, sch.exercises.map((e) => e.id))]
    .some((c) => c.status === "blocked");
  if (blocked) return res.status(409).json({ detail: "Student practice restrictions block booking" });
  const conflict = [...bookings.values()].some((b) => {
    if (b.student_id !== st.id || b.status !== "confirmed") return false;
    const other = schedules.get(b.schedule_id);
    return other && other.id !== sch.id && !other.cancelled_at && other.starts_at < sch.ends_at && other.ends_at > sch.starts_at;
  });
  if (conflict) return res.status(409).json({ detail: "Student already booked at this time" });
  let available = sch.capacity - scheduleCounts(sch.id).confirmed;
  available = promoteWaitlist(sch, req.user.id, catalogMap, available);
  if (available <= 0 && !sch.waitlist_enabled) return res.status(409).json({ detail: "Schedule is full" });
  const status = available > 0 ? "confirmed" : "waitlisted";
  const booking = existing || { id: crypto.randomUUID(), schedule_id: sch.id, student_id: st.id, attendance: null };
  booking.status = status;
  booking.requested_at = nowIso;
  booking.confirmed_at = null;
  booking.adapted_plan = null;
  bookings.set(booking.id, booking);
  return res.status(201).json({
    id: booking.id,
    student_id: st.id,
    student_name: st.full_name,
    status: booking.status,
    attendance: booking.attendance,
    requested_at: booking.requested_at,
    position: status === "waitlisted" ? scheduleCounts(sch.id).waitlisted : null,
    confirmed_at: null,
    payment: null,
  });
});

api.post("/bookings/:booking_id/cancel", requireAuth, withOrg(ADMIN_ROLES), (req, res) => {
  const b = bookings.get(req.params.booking_id);
  const sch = b ? schedules.get(b.schedule_id) : null;
  if (!b || !sch || sch.organization_id !== req.org.id) return res.status(404).json({ detail: "Booking not found" });
  if (b.status === "cancelled") return res.status(204).end();
  if (sch.cancelled_at || sch.starts_at <= new Date().toISOString()) {
    return res.status(409).json({ detail: "Schedule is closed for booking changes" });
  }
  const wasConfirmed = b.status === "confirmed";
  b.status = "cancelled";
  b.confirmed_at = null;
  if (wasConfirmed) {
    const { config } = getOrCreateSettings(req.org.id);
    const catalogMap = new Map(config.exercises.map((e) => [e.id, e]));
    promoteWaitlist(sch, req.user.id, catalogMap, sch.capacity - scheduleCounts(sch.id).confirmed);
  }
  return res.status(204).end();
});

api.post("/attendance/:booking_id", requireAuth, withOrg(STUDIO_ROLES), (req, res) => {
  res.setHeader("Cache-Control", "private, no-store");
  const b = bookings.get(req.params.booking_id);
  const sch = b ? schedules.get(b.schedule_id) : null;
  if (!b || !sch || sch.organization_id !== req.org.id) return res.status(404).json({ detail: "Booking not found" });
  const scopedTeacherId = getEffectiveTeacherId(req);
  if (scopedTeacherId && sch.instructor_id !== scopedTeacherId) {
    return res.status(403).json({ detail: "Roster access is restricted" });
  }
  if (sch.cancelled_at || b.status !== "confirmed") {
    return res.status(409).json({ detail: "Attendance is only available after the start for confirmed bookings" });
  }
  b.attendance = req.body?.attendance ?? null;
  const st = students.get(b.student_id);
  return res.json({
    id: b.id,
    student_id: b.student_id,
    student_name: st ? studentDisplayName(st, req.membership.role) : "Ученик",
    status: b.status,
    attendance: b.attendance,
    requested_at: b.requested_at,
    position: null,
    confirmed_at: b.confirmed_at,
    payment: ADMIN_ROLES.has(req.membership.role) ? payments.get(b.id) || null : null,
  });
});

api.put("/bookings/:booking_id/payment", requireAuth, withOrg(ADMIN_ROLES), (req, res) => {
  res.setHeader("Cache-Control", "private, no-store");
  const b = bookings.get(req.params.booking_id);
  const sch = b ? schedules.get(b.schedule_id) : null;
  if (!b || !sch || sch.organization_id !== req.org.id) return res.status(404).json({ detail: "Booking not found" });
  if (b.status !== "confirmed" && !payments.has(b.id)) {
    return res.status(409).json({ detail: "Booking is not confirmed" });
  }
  const amount = Number(req.body?.amount_minor);
  if (!Number.isInteger(amount) || amount < 1 || amount > 100_000_000) {
    return res.status(422).json({ detail: "Invalid amount_minor" });
  }
  const rec = { amount_minor: amount, status: "paid", updated_at: new Date().toISOString() };
  payments.set(b.id, rec);
  return res.json(rec);
});

// --- Knowledge base ---
api.get("/knowledge/sources", requireAuth, withOrg(STUDIO_ROLES), (req, res) => {
  const list = [...knowledgeSources.values()]
    .filter((s) => s.organization_id === req.org.id)
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .map((s) => serializeSource(s, false));
  res.json(list);
});

api.post("/knowledge/sources", requireAuth, withOrg(ADMIN_ROLES), (req, res) => {
  const title = String(req.body?.title || "").trim();
  const sourceType = req.body?.source_type === "text" ? "text" : "markdown";
  const content = String(req.body?.content || "").trim();
  if (title.length < 2 || !content) return res.status(422).json({ detail: "Invalid knowledge source" });
  const source = {
    id: crypto.randomUUID(),
    organization_id: req.org.id,
    title,
    source_type: sourceType,
    status: "pending",
    created_at: new Date().toISOString(),
    indexed_at: null,
    processing_error: null,
    student_visible: false,
    context: null,
    raw_content: content,
  };
  knowledgeSources.set(source.id, source);
  indexSource(source, content);
  return res.status(201).json(serializeSource(source, false));
});

api.post("/knowledge/sources/upload", requireAuth, withOrg(ADMIN_ROLES), upload.single("file"), (req, res) => {
  const file = req.file;
  if (!file || !file.size) return res.status(422).json({ detail: "File is empty" });
  const ext = path.extname(file.originalname || "").toLowerCase();
  const mediaType = ALLOWED_EXTENSIONS.get(ext);
  if (!mediaType) return res.status(422).json({ detail: "Unsupported file format" });
  const title = String(req.body?.title || path.basename(file.originalname, ext) || "Материал").trim();
  const context = req.body?.context ? String(req.body.context).trim() : null;
  const isText = [".txt", ".md", ".csv", ".json"].includes(ext);
  const rawText = isText ? file.buffer.toString("utf8") : "";
  const source = {
    id: crypto.randomUUID(),
    organization_id: req.org.id,
    title: title.slice(0, 300),
    source_type: ext === ".md" ? "markdown" : isText ? "text" : ext.slice(1),
    status: "pending",
    created_at: new Date().toISOString(),
    indexed_at: null,
    processing_error: null,
    student_visible: false,
    context,
    raw_content: rawText,
  };
  knowledgeSources.set(source.id, source);
  knowledgeFiles.set(source.id, {
    filename: file.originalname,
    media_type: mediaType,
    size_bytes: file.size,
    data: file.buffer,
  });
  indexSource(source, rawText);
  return res.status(201).json(serializeSource(source, false));
});

api.get("/knowledge/sources/:source_id", requireAuth, withOrg(STUDIO_ROLES), (req, res) => {
  const source = knowledgeSources.get(req.params.source_id);
  if (!source || source.organization_id !== req.org.id) return res.status(404).json({ detail: "Source not found" });
  return res.json(serializeSource(source, true));
});

api.patch("/knowledge/sources/:source_id/context", requireAuth, withOrg(ADMIN_ROLES), (req, res) => {
  const source = knowledgeSources.get(req.params.source_id);
  if (!source || source.organization_id !== req.org.id) return res.status(404).json({ detail: "Source not found" });
  source.context = req.body?.context ? String(req.body.context).trim() : null;
  source.student_visible = false;
  indexSource(source, source.raw_content);
  return res.json(serializeSource(source, true));
});

api.post("/knowledge/sources/:source_id/index", requireAuth, withOrg(ADMIN_ROLES), (req, res) => {
  const source = knowledgeSources.get(req.params.source_id);
  if (!source || source.organization_id !== req.org.id) return res.status(404).json({ detail: "Source not found" });
  source.student_visible = false;
  indexSource(source, source.raw_content);
  return res.json(serializeSource(source, false));
});

api.put("/knowledge/sources/:source_id/student-publication", requireAuth, withOrg(ADMIN_ROLES), (req, res) => {
  const source = knowledgeSources.get(req.params.source_id);
  if (!source || source.organization_id !== req.org.id) return res.status(404).json({ detail: "Source not found" });
  if (req.body?.indexed_at && req.body.indexed_at !== source.indexed_at) {
    return res.status(409).json({ detail: "Source changed before publishing" });
  }
  source.student_visible = Boolean(req.body?.student_visible);
  return res.json(serializeSource(source, false));
});

api.get("/knowledge/sources/:source_id/chunks", requireAuth, withOrg(STUDIO_ROLES), (req, res) => {
  const source = knowledgeSources.get(req.params.source_id);
  if (!source || source.organization_id !== req.org.id) return res.status(404).json({ detail: "Source not found" });
  const chunks = [...knowledgeChunks.values()]
    .filter((c) => c.source_id === source.id)
    .sort((a, b) => a.chunk_index - b.chunk_index)
    .map(({ id, source_id, chunk_index, content }) => ({ id, source_id, chunk_index, content }));
  return res.json(chunks);
});

api.get("/knowledge/sources/:source_id/file", requireAuth, withOrg(STUDIO_ROLES), (req, res) => {
  const source = knowledgeSources.get(req.params.source_id);
  const file = source ? knowledgeFiles.get(source.id) : null;
  if (!source || source.organization_id !== req.org.id || !file) {
    return res.status(404).json({ detail: "Knowledge file not found" });
  }
  res.setHeader("Accept-Ranges", "bytes");
  res.setHeader("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(file.filename)}`);
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Content-Type", file.media_type);
  const range = req.headers.range;
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (match) {
      const start = match[1] ? Number(match[1]) : 0;
      const end = match[2] ? Math.min(file.size_bytes - 1, Number(match[2])) : file.size_bytes - 1;
      if (start <= end && start < file.size_bytes) {
        res.status(206);
        res.setHeader("Content-Range", `bytes ${start}-${end}/${file.size_bytes}`);
        return res.send(file.data.subarray(start, end + 1));
      }
    }
  }
  return res.send(file.data);
});

// --- AI Tutor & history ---
api.post("/ai/ask", requireAuth, (req, res) => {
  const orgId = req.body?.organization_id;
  const access = resolveOrgAccess(req, res, STUDIO_ROLES, orgId);
  if (!access) return undefined;
  const question = String(req.body?.question || "").trim();
  const limit = Math.min(10, Math.max(1, Number(req.body?.limit || 5)));
  if (question.length < 2) return res.status(422).json({ detail: "Invalid question" });
  const matches = searchKnowledge(access.org.id, question, limit);
  const citations = matches.map(({ chunk, source }) => ({
    source_id: source.id,
    title: source.title,
    chunk_id: chunk.id,
    chunk_index: chunk.chunk_index,
    source_type: source.source_type,
    file_url: knowledgeFiles.has(source.id)
      ? `${API_PREFIX}/knowledge/sources/${source.id}/file?organization_id=${access.org.id}`
      : null,
    indexed_at: source.indexed_at,
  }));
  const answers = matches.map(({ chunk, source }) => `[${source.title}] ${chunk.content}`);
  const result = {
    answer: answers.join("\n\n") || "В базе знаний нет достаточно релевантных материалов для ответа.",
    citations,
    grounded: citations.length > 0,
    generation_status: "disabled",
  };
  const reqId = crypto.randomUUID();
  aiRequests.set(reqId, {
    id: reqId,
    organization_id: access.org.id,
    user_id: req.user.id,
    question,
    created_at: new Date().toISOString(),
    result,
  });
  return res.json(result);
});

api.get("/ai/requests", requireAuth, withOrg(STUDIO_ROLES), (req, res) => {
  res.setHeader("Cache-Control", "private, no-store");
  const limit = Math.min(50, Math.max(1, Number(req.query.limit || 20)));
  const beforeId = req.query.before || null;
  let rows = [...aiRequests.values()]
    .filter((r) => r.organization_id === req.org.id && r.user_id === req.user.id)
    .sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id));
  if (beforeId) {
    const idx = rows.findIndex((r) => r.id === beforeId);
    if (idx === -1) return res.status(404).json({ detail: "AI request not found" });
    rows = rows.slice(idx + 1);
  }
  const page = rows.slice(0, limit);
  return res.json({
    items: page.map(({ id, question, created_at }) => ({ id, question, created_at })),
    next_before: rows.length > limit ? page[page.length - 1].id : null,
  });
});

api.get("/ai/requests/:request_id", requireAuth, withOrg(STUDIO_ROLES), (req, res) => {
  res.setHeader("Cache-Control", "private, no-store");
  const entry = aiRequests.get(req.params.request_id);
  if (!entry || entry.organization_id !== req.org.id || entry.user_id !== req.user.id) {
    return res.status(404).json({ detail: "AI request not found" });
  }
  return res.json({ id: entry.id, question: entry.question, created_at: entry.created_at, result: entry.result });
});

api.post("/ai/transcribe", requireAuth, withOrg(STUDIO_ROLES), (_req, res) => {
  res.status(503).json({ detail: "Voice recognition unavailable" });
});

// --- Chat & Student Portal ---
api.get("/staff/chat/options", requireAuth, withOrg(STUDIO_ROLES), (req, res) => {
  res.setHeader("Cache-Control", "private, no-store");
  const { config } = getOrCreateSettings(req.org.id);
  res.json({
    enabled: config.llm_provider === "ollama",
    available: false,
    models: [],
    default_model: config.llm_model,
    agents: STAFF_AGENTS,
  });
});

api.post("/staff/chat", requireAuth, withOrg(STUDIO_ROLES), (req, res) => {
  const { config } = getOrCreateSettings(req.org.id);
  if (config.llm_provider !== "ollama") return res.status(422).json({ detail: "Enable Ollama in studio settings" });
  return res.status(503).json({ detail: "Ollama generation is unavailable" });
});

function instructorName(id) {
  if (!id) return "Преподаватель";
  return users.get(id)?.full_name || "Преподаватель";
}

function classifyScheduleFormat(sch) {
  const title = String(sch?.plan?.title || "");
  if ((sch?.capacity || 0) <= 2 || /индивидуал|персональн/i.test(title)) {
    return "individual";
  }
  return "group";
}

function buildStudentReminders(orgId, stId) {
  const nowMs = Date.now();
  const reminders = [];

  for (const b of bookings.values()) {
    if (b.student_id !== stId || b.status !== "confirmed") continue;
    const sch = schedules.get(b.schedule_id);
    if (!sch || sch.organization_id !== orgId || sch.cancelled_at) continue;
    const startMs = Date.parse(sch.starts_at);
    if (startMs >= nowMs - 3600_000 && startMs <= nowMs + 7 * 86400_000) {
      if (!b.confirmed_at) {
        const within24h = startMs - nowMs <= 24 * 3600_000;
        reminders.push({
          id: `rem-visit-${b.id}`,
          kind: "visit",
          urgency: within24h ? "high" : "medium",
          title: `Подтвердите посещение: ${sch.plan.title}`,
          subtitle: `${sch.room} · ${instructorName(sch.instructor_id)}`,
          due_at: sch.starts_at,
          booking_id: b.id,
          schedule_id: sch.id,
          payment_schedule_id: null,
          amount_minor: null,
        });
      }
      const pay = payments.get(b.id);
      if (!pay) {
        reminders.push({
          id: `rem-pay-booking-${b.id}`,
          kind: "payment",
          urgency: startMs - nowMs <= 48 * 3600_000 ? "high" : "low",
          title: `Оплата занятия: ${sch.plan.title}`,
          subtitle: "Оплата пока не отмечена — можно подтвердить перевод",
          due_at: sch.starts_at,
          booking_id: b.id,
          schedule_id: sch.id,
          payment_schedule_id: null,
          amount_minor: 140000,
        });
      }
    }
  }

  for (const ps of paymentSchedules.values()) {
    if (ps.organization_id !== orgId || ps.student_id !== stId) continue;
    const ser = serializePaymentSchedule(ps, "student");
    if (ser.debt_minor > 0) {
      const overdue = ps.due_date ? Date.parse(ps.due_date) < nowMs : false;
      reminders.push({
        id: `rem-pay-ps-${ps.id}`,
        kind: "payment",
        urgency: overdue ? "high" : "medium",
        title: `Платёж по абонементу: ${ps.title}`,
        subtitle: overdue ? "Срок оплаты наступил" : "Остаток по графику платежей",
        due_at: ps.due_date || new Date(nowMs + 7 * 86400_000).toISOString(),
        booking_id: null,
        schedule_id: ps.schedule_id || null,
        payment_schedule_id: ps.id,
        amount_minor: ser.debt_minor,
      });
    }
  }

  const weight = { high: 0, medium: 1, low: 2 };
  reminders.sort((a, b) => weight[a.urgency] - weight[b.urgency] || String(a.due_at).localeCompare(String(b.due_at)));
  return reminders;
}

api.get("/student/library", requireAuth, withOrg(new Set(["student"])), (req, res) => {
  res.setHeader("Cache-Control", "private, no-store");
  const st = findLinkedStudent(req.org.id, req.user.id);
  if (!st) return res.status(403).json({ detail: "Active student profile is required" });
  const q = String(req.query.q || "").trim().toLowerCase();
  const sources = [...knowledgeSources.values()]
    .filter((s) => s.organization_id === req.org.id && s.status === "indexed" && s.student_visible)
    .filter((s) => {
      if (!q) return true;
      const words = q.split(/[^a-zа-яё0-9]+/i).filter((w) => w.length >= 2);
      if (!words.length) return true;
      const hay = `${s.title} ${s.raw_content || ""}`.toLowerCase();
      return words.some((w) => hay.includes(w));
    })
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
    .map((s) => ({
      id: s.id,
      title: s.title,
      source_type: s.source_type,
      excerpt: String(s.raw_content || "").slice(0, 260),
      content: String(s.raw_content || ""),
      created_at: s.created_at,
    }));

  const topics = [...new Set(
    [...schedules.values()]
      .filter((sch) => sch.organization_id === req.org.id && !sch.cancelled_at)
      .map((sch) => sch.plan?.title)
      .filter(Boolean)
  )].slice(0, 8);

  return res.json({ sources, topics });
});

api.get("/student/subscriptions", requireAuth, withOrg(new Set(["student"])), (req, res) => {
  res.setHeader("Cache-Control", "private, no-store");
  const st = findLinkedStudent(req.org.id, req.user.id);
  if (!st) return res.status(403).json({ detail: "Active student profile is required" });
  const items = [...subscriptionPlans.values()]
    .filter((p) => p.organization_id === req.org.id && p.is_active)
    .sort((a, b) => a.price_minor - b.price_minor)
    .map((p) => ({
      id: p.id,
      organization_id: p.organization_id,
      instructor_id: p.instructor_id || null,
      instructor_name: instructorName(p.instructor_id),
      room: p.room || null,
      title: p.title,
      description: p.description || "",
      sessions_count: p.sessions_count,
      duration_days: p.duration_days,
      price_minor: p.price_minor,
      is_active: Boolean(p.is_active),
      created_at: p.created_at,
      updated_at: p.updated_at,
    }));
  return res.json(items);
});

api.post("/student/subscriptions/select", requireAuth, withOrg(new Set(["student"])), (req, res) => {
  res.setHeader("Cache-Control", "private, no-store");
  const st = findLinkedStudent(req.org.id, req.user.id);
  if (!st) return res.status(403).json({ detail: "Active student profile is required" });
  const planId = String(req.body?.subscription_plan_id || "");
  const plan = subscriptionPlans.get(planId);
  if (!plan || plan.organization_id !== req.org.id || !plan.is_active) {
    return res.status(404).json({ detail: "Абонемент не найден" });
  }
  const now = new Date();
  const dueIso = new Date(now.getTime() + 7 * 86400_000).toISOString();
  const id = crypto.randomUUID();
  const ps = {
    id,
    organization_id: req.org.id,
    student_id: st.id,
    schedule_id: null,
    instructor_id: plan.instructor_id || null,
    subscription_plan_id: plan.id,
    title: plan.title,
    base_amount_minor: plan.price_minor,
    discount_minor: 0,
    discount_label: null,
    paid_amount_minor: 0,
    due_date: dueIso,
    installments: [
      {
        id: `i-${crypto.randomUUID().slice(0, 8)}`,
        due_date: dueIso,
        amount_minor: plan.price_minor,
        status: "pending",
        note: `Выбран учеником в кабинете · ${plan.sessions_count} занятий`,
      },
    ],
    notes: `Оформлен учеником ${now.toLocaleDateString("ru-RU")}. Ожидает оплаты.`,
    updated_at: now.toISOString(),
  };
  paymentSchedules.set(id, ps);
  return res.status(201).json(serializePaymentSchedule(ps, "student"));
});

api.post("/student/payment-schedules/:id/report-payment", requireAuth, withOrg(new Set(["student"])), (req, res) => {
  res.setHeader("Cache-Control", "private, no-store");
  const st = findLinkedStudent(req.org.id, req.user.id);
  if (!st) return res.status(403).json({ detail: "Active student profile is required" });
  const ps = paymentSchedules.get(req.params.id);
  if (!ps || ps.organization_id !== req.org.id || ps.student_id !== st.id) {
    return res.status(404).json({ detail: "График платежей не найден" });
  }
  const amount = Number(req.body?.amount_minor);
  if (!Number.isInteger(amount) || amount < 1 || amount > 100_000_000) {
    return res.status(422).json({ detail: "Укажите корректную сумму оплаты" });
  }
  const note = String(req.body?.note || "").trim();
  const stamp = new Date().toLocaleDateString("ru-RU");
  const rub = Math.round(amount / 100).toLocaleString("ru-RU");
  const reportText = `Ученик сообщил об оплате ${rub} ₽ (${stamp})${note ? `: ${note}` : ""} — ожидает проверки администратора.`;
  ps.notes = ps.notes ? `${ps.notes}\n${reportText}` : reportText;
  if (Array.isArray(ps.installments)) {
    const idx = ps.installments.findIndex((i) => i.status !== "paid");
    if (idx >= 0) {
      ps.installments[idx] = {
        ...ps.installments[idx],
        note: `Сообщил об оплате ${rub} ₽ (${stamp}) — на проверке`,
      };
    }
  }
  ps.updated_at = new Date().toISOString();
  return res.json(serializePaymentSchedule(ps, "student"));
});

api.post("/student/chat", requireAuth, withOrg(new Set(["student"])), (req, res) => {
  res.setHeader("Cache-Control", "private, no-store");
  const st = findLinkedStudent(req.org.id, req.user.id);
  if (!st) return res.status(403).json({ detail: "Active student profile is required" });
  const rawQuestion = String(req.body?.question || "").trim();
  const topic = String(req.body?.topic || "").trim();
  const combinedQuery = [topic, rawQuestion].filter(Boolean).join(" ");
  const qLower = combinedQuery.toLowerCase();

  const matches = searchKnowledge(req.org.id, combinedQuery, 3, { studentOnly: true });
  const quotes = matches.map(({ chunk, source }) => ({
    source_id: source.id,
    chunk_id: chunk.id,
    title: source.title,
    text: chunk.content.slice(0, 600),
  }));

  const reminders = buildStudentReminders(req.org.id, st.id);
  const myPs = [...paymentSchedules.values()]
    .filter((ps) => ps.organization_id === req.org.id && ps.student_id === st.id)
    .map((ps) => serializePaymentSchedule(ps, "student"));

  // Smart MAX-bot / studio assistant replies backed by real PostgreSQL data
  if (/напоминан|что мне|скоро/.test(qLower)) {
    const answer = reminders.length
      ? `У вас ${reminders.length} актуальных напоминаний: ${reminders.slice(0, 3).map((r) => `• ${r.title}`).join("\n")}`
      : "На ближайшие дни срочных напоминаний нет — все посещения и платежи под контролем.";
    return res.json({ answer, quotes });
  }
  if (/оплат|платеж|долг|счет|счёт|абонемент/.test(qLower)) {
    const totalDebt = myPs.reduce((s, p) => s + p.debt_minor, 0);
    const totalPaid = myPs.reduce((s, p) => s + p.paid_amount_minor, 0);
    const debtRub = Math.round(totalDebt / 100).toLocaleString("ru-RU");
    const paidRub = Math.round(totalPaid / 100).toLocaleString("ru-RU");
    const answer = myPs.length
      ? `Активных графиков платежей: ${myPs.length}. Оплачено: ${paidRub} ₽. Остаток к оплате: ${debtRub} ₽. Вы можете выбрать новый абонемент или сообщить об оплате во вкладке «Платежи и абонемент».`
      : "У вас пока нет активного абонемента. Откройте выпадающий список во вкладке «Платежи и абонемент», чтобы выбрать подходящую программу.";
    return res.json({ answer, quotes });
  }
  if (/расписан|занят|когда|индивидуал|групп/.test(qLower) && !quotes.length) {
    const upcoming = [...bookings.values()]
      .filter((b) => b.student_id === st.id && ["confirmed", "waitlisted"].includes(b.status))
      .map((b) => schedules.get(b.schedule_id))
      .filter((sch) => sch && sch.organization_id === req.org.id && !sch.cancelled_at && Date.parse(sch.starts_at) >= Date.now() - 3600_000)
      .sort((a, b) => a.starts_at.localeCompare(b.starts_at));
    const answer = upcoming.length
      ? `Ваши ближайшие занятия (${upcoming.length}): ${upcoming.slice(0, 3).map((s) => `«${s.plan.title}» (${s.room}, ${classifyScheduleFormat(s) === "individual" ? "индивидуальное" : "группа"})`).join("; ")}.`
      : "На ближайшее время записей нет. Вы можете записаться на групповое или индивидуальное занятие во вкладке «Расписание».";
    return res.json({ answer, quotes });
  }

  if (!quotes.length) {
    return res.json({
      answer: `${NO_YOGA_ANSWER} Попробуйте спросить про дыхание, подготовку к занятию, расписание или оплату абонемента.`,
      quotes: [],
    });
  }
  return res.json({
    answer: topic
      ? `Подобрал материалы студии по теме «${topic}».`
      : "В одобренных материалах библиотеки студии нашлись эти фрагменты.",
    quotes,
  });
});

api.get("/student/portal", requireAuth, withOrg(new Set(["student"])), (req, res) => {
  res.setHeader("Cache-Control", "private, no-store");
  const st = findLinkedStudent(req.org.id, req.user.id);
  if (!st) return res.status(403).json({ detail: "Active student profile is required" });
  const nowMs = Date.now();
  const rows = [];
  const recent = [];
  const myBookingsBySchedule = new Map();

  for (const b of bookings.values()) {
    if (b.student_id !== st.id) continue;
    const sch = schedules.get(b.schedule_id);
    if (!sch || sch.organization_id !== req.org.id || sch.cancelled_at) continue;
    if (b.status !== "cancelled") {
      myBookingsBySchedule.set(sch.id, b);
    }
    const startMs = Date.parse(sch.starts_at);
    const entry = {
      id: b.id,
      schedule_id: sch.id,
      title: sch.plan.title,
      objective: sch.plan.objective || "",
      room: sch.room,
      instructor_name: instructorName(sch.instructor_id),
      format: classifyScheduleFormat(sch),
      timezone: sch.timezone,
      starts_at: sch.starts_at,
      ends_at: sch.ends_at,
      status: b.status,
      confirmed_at: b.confirmed_at,
      payment: payments.get(b.id) || null,
    };
    if (startMs >= nowMs - 3600_000 && startMs <= nowMs + 14 * 86400_000 && ["confirmed", "waitlisted"].includes(b.status)) {
      rows.push(entry);
    } else if (startMs < nowMs - 3600_000 && startMs >= nowMs - 30 * 86400_000 && b.status === "confirmed") {
      recent.push(entry);
    }
  }
  rows.sort((a, b) => a.starts_at.localeCompare(b.starts_at));
  recent.sort((a, b) => b.starts_at.localeCompare(a.starts_at));

  const available_schedules = [];
  for (const sch of schedules.values()) {
    if (sch.organization_id !== req.org.id || sch.cancelled_at) continue;
    const startMs = Date.parse(sch.starts_at);
    if (startMs < nowMs - 1800_000 || startMs > nowMs + 14 * 86400_000) continue;
    const counts = scheduleCounts(sch.id);
    const mine = myBookingsBySchedule.get(sch.id) || null;
    available_schedules.push({
      id: sch.id,
      title: sch.plan.title,
      objective: sch.plan.objective || "",
      room: sch.room,
      instructor_name: instructorName(sch.instructor_id),
      format: classifyScheduleFormat(sch),
      timezone: sch.timezone,
      starts_at: sch.starts_at,
      ends_at: sch.ends_at,
      capacity: sch.capacity,
      confirmed: counts.confirmed,
      waitlisted: counts.waitlisted,
      waitlist_enabled: Boolean(sch.waitlist_enabled),
      my_booking_id: mine ? mine.id : null,
      my_booking_status: mine ? mine.status : null,
      my_confirmed_at: mine ? mine.confirmed_at : null,
    });
  }
  available_schedules.sort((a, b) => a.starts_at.localeCompare(b.starts_at));

  const reminders = buildStudentReminders(req.org.id, st.id);
  return res.json({ bookings: rows, recent, available_schedules, reminders });
});

api.post("/student/schedules/:schedule_id/book", requireAuth, withOrg(new Set(["student"])), (req, res) => {
  res.setHeader("Cache-Control", "private, no-store");
  const st = findLinkedStudent(req.org.id, req.user.id);
  if (!st) return res.status(403).json({ detail: "Active student profile is required" });
  const sch = schedules.get(req.params.schedule_id);
  if (!sch || sch.organization_id !== req.org.id || sch.cancelled_at) {
    return res.status(404).json({ detail: "Занятие не найдено" });
  }
  const existing = [...bookings.values()].find(
    (b) => b.schedule_id === sch.id && b.student_id === st.id && b.status !== "cancelled"
  );
  if (existing) {
    return res.status(409).json({ detail: "Вы уже записаны на это занятие" });
  }
  const counts = scheduleCounts(sch.id);
  const status = counts.confirmed < sch.capacity ? "confirmed" : sch.waitlist_enabled ? "waitlisted" : null;
  if (!status) {
    return res.status(409).json({ detail: "Свободных мест на занятие нет" });
  }
  const nowIso = new Date().toISOString();
  const id = crypto.randomUUID();
  const booking = {
    id,
    organization_id: req.org.id,
    schedule_id: sch.id,
    student_id: st.id,
    status,
    attendance: null,
    requested_at: nowIso,
    confirmed_at: null,
    cancelled_at: null,
    position: status === "waitlisted" ? counts.waitlisted + 1 : null,
  };
  bookings.set(id, booking);
  return res.status(201).json({
    id: booking.id,
    schedule_id: sch.id,
    status: booking.status,
    confirmed_at: booking.confirmed_at,
  });
});

api.post("/student/bookings/:booking_id/cancel", requireAuth, withOrg(new Set(["student"])), (req, res) => {
  res.setHeader("Cache-Control", "private, no-store");
  const st = findLinkedStudent(req.org.id, req.user.id);
  if (!st) return res.status(403).json({ detail: "Active student profile is required" });
  const b = bookings.get(req.params.booking_id);
  const sch = b ? schedules.get(b.schedule_id) : null;
  if (!b || !sch || b.student_id !== st.id || sch.organization_id !== req.org.id) {
    return res.status(404).json({ detail: "Запись не найдена" });
  }
  b.status = "cancelled";
  b.cancelled_at = new Date().toISOString();
  return res.json({ status: b.status });
});

function defaultMaxBotConfig(orgId) {
  const orgName = organizations.get(orgId)?.name || "Студия";
  return {
    bot_name: `MAX-бот · ${orgName}`,
    welcome_message: `Здравствуйте! Я MAX-бот студии «${orgName}». Помогу посмотреть групповые и индивидуальные занятия, напомню о визитах и оплатах, подберу абонемент и найду материалы в библиотеке по теме урока.`,
    accent_color: "#1f4a3a",
    show_reminders: true,
    show_group_schedule: true,
    show_individual_schedule: true,
    show_subscription_picker: true,
    show_payments: true,
    show_library_search: true,
    allow_self_booking: true,
    reminder_hours_before: 24,
    payment_hint: "Оплата переводом по СБП или в зале студии. После перевода нажмите «Подтвердить оплату».",
    quick_replies: ["Напоминания", "Группы", "Индивидуальные", "Абонемент и оплаты"],
  };
}

function getMaxBotConfig(orgId) {
  const rec = getOrCreateSettings(orgId);
  const defaults = defaultMaxBotConfig(orgId);
  const saved = rec.config?.max_bot && typeof rec.config.max_bot === "object" ? rec.config.max_bot : {};
  return {
    ...defaults,
    ...saved,
    quick_replies: Array.isArray(saved.quick_replies)
      ? saved.quick_replies.map((s) => String(s).trim()).filter(Boolean).slice(0, 8)
      : defaults.quick_replies,
    reminder_hours_before: Math.max(1, Math.min(168, Number(saved.reminder_hours_before ?? defaults.reminder_hours_before) || 24)),
  };
}

api.get("/student/max-bot-config", requireAuth, withOrg(new Set(["student"])), (req, res) => {
  res.setHeader("Cache-Control", "private, no-store");
  return res.json(getMaxBotConfig(req.org.id));
});

api.get("/studio/max-bot-settings", requireAuth, withOrg(ADMIN_ROLES), (req, res) => {
  res.setHeader("Cache-Control", "private, no-store");
  const orgId = req.org.id;
  const nowMs = Date.now();
  const config = getMaxBotConfig(orgId);

  const previewSchedules = [...schedules.values()]
    .filter((sch) => sch.organization_id === orgId && !sch.cancelled_at && Date.parse(sch.starts_at) >= nowMs - 3600_000)
    .sort((a, b) => a.starts_at.localeCompare(b.starts_at))
    .slice(0, 8)
    .map((sch) => {
      const counts = scheduleCounts(sch.id);
      return {
        id: sch.id,
        title: sch.plan.title,
        objective: sch.plan.objective || "",
        room: sch.room,
        instructor_name: instructorName(sch.instructor_id),
        format: classifyScheduleFormat(sch),
        timezone: sch.timezone,
        starts_at: sch.starts_at,
        ends_at: sch.ends_at,
        capacity: sch.capacity,
        confirmed: counts.confirmed,
        waitlisted: counts.waitlisted,
        waitlist_enabled: Boolean(sch.waitlist_enabled),
        my_booking_id: null,
        my_booking_status: null,
        my_confirmed_at: null,
      };
    });

  const previewSubs = [...subscriptionPlans.values()]
    .filter((p) => p.organization_id === orgId && p.is_active)
    .sort((a, b) => a.price_minor - b.price_minor)
    .map((p) => ({
      ...p,
      instructor_name: instructorName(p.instructor_id),
    }));

  const approvedSources = [...knowledgeSources.values()].filter(
    (s) => s.organization_id === orgId && s.status === "indexed" && s.student_visible
  );
  const topics = [...new Set(previewSchedules.map((s) => s.title).filter(Boolean))].slice(0, 6);

  const sampleReminders = [];
  if (previewSchedules[0]) {
    sampleReminders.push({
      id: "preview-rem-visit",
      kind: "visit",
      urgency: "high",
      title: `Подтвердите посещение: ${previewSchedules[0].title}`,
      subtitle: `${previewSchedules[0].room} · ${previewSchedules[0].instructor_name}`,
      due_at: previewSchedules[0].starts_at,
      booking_id: null,
      schedule_id: previewSchedules[0].id,
      payment_schedule_id: null,
      amount_minor: null,
    });
  }
  if (previewSubs[0]) {
    sampleReminders.push({
      id: "preview-rem-pay",
      kind: "payment",
      urgency: "medium",
      title: `Платёж по абонементу: ${previewSubs[0].title}`,
      subtitle: "Пример напоминания об оплате",
      due_at: new Date(nowMs + 2 * 86400_000).toISOString(),
      booking_id: null,
      schedule_id: null,
      payment_schedule_id: null,
      amount_minor: previewSubs[0].price_minor,
    });
  }

  return res.json({
    config,
    preview: {
      schedules: previewSchedules,
      subscriptions: previewSubs,
      topics,
      reminders: sampleReminders,
      approved_sources_count: approvedSources.length,
      student_count: [...students.values()].filter((s) => s.organization_id === orgId && s.is_active).length,
    },
  });
});

api.put("/studio/max-bot-settings", requireAuth, withOrg(ADMIN_ROLES), (req, res) => {
  const orgId = req.org.id;
  const rec = getOrCreateSettings(orgId);
  const body = req.body || {};
  const current = getMaxBotConfig(orgId);
  const next = {
    bot_name: String(body.bot_name ?? current.bot_name).trim().slice(0, 80) || current.bot_name,
    welcome_message: String(body.welcome_message ?? current.welcome_message).trim().slice(0, 600) || current.welcome_message,
    accent_color: /^#[0-9a-fA-F]{6}$/.test(String(body.accent_color || "")) ? String(body.accent_color) : current.accent_color,
    show_reminders: body.show_reminders !== undefined ? Boolean(body.show_reminders) : current.show_reminders,
    show_group_schedule: body.show_group_schedule !== undefined ? Boolean(body.show_group_schedule) : current.show_group_schedule,
    show_individual_schedule: body.show_individual_schedule !== undefined ? Boolean(body.show_individual_schedule) : current.show_individual_schedule,
    show_subscription_picker: body.show_subscription_picker !== undefined ? Boolean(body.show_subscription_picker) : current.show_subscription_picker,
    show_payments: body.show_payments !== undefined ? Boolean(body.show_payments) : current.show_payments,
    show_library_search: body.show_library_search !== undefined ? Boolean(body.show_library_search) : current.show_library_search,
    allow_self_booking: body.allow_self_booking !== undefined ? Boolean(body.allow_self_booking) : current.allow_self_booking,
    reminder_hours_before: Math.max(1, Math.min(168, Number(body.reminder_hours_before ?? current.reminder_hours_before) || 24)),
    payment_hint: String(body.payment_hint ?? current.payment_hint).trim().slice(0, 300),
    quick_replies: Array.isArray(body.quick_replies)
      ? body.quick_replies.map((s) => String(s).trim()).filter(Boolean).slice(0, 8)
      : current.quick_replies,
  };
  rec.config = { ...rec.config, max_bot: next };
  rec.version += 1;
  return res.json({ config: next, version: rec.version });
});

api.post("/studio/max-bot-preview-chat", requireAuth, withOrg(ADMIN_ROLES), (req, res) => {
  res.setHeader("Cache-Control", "private, no-store");
  const rawQuestion = String(req.body?.question || "").trim();
  const topic = String(req.body?.topic || "").trim();
  const combinedQuery = [topic, rawQuestion].filter(Boolean).join(" ");
  const matches = searchKnowledge(req.org.id, combinedQuery, 3, { studentOnly: true });
  const quotes = matches.map(({ chunk, source }) => ({
    source_id: source.id,
    chunk_id: chunk.id,
    title: source.title,
    text: chunk.content.slice(0, 600),
  }));
  if (!quotes.length) {
    return res.json({
      answer: `${NO_YOGA_ANSWER} (Предпросмотр админки: поиск идёт только по материалам с флагом «Видно ученикам».)`,
      quotes: [],
    });
  }
  return res.json({
    answer: topic
      ? `Подобрал одобренные материалы по теме «${topic}».`
      : "В одобренных материалах библиотеки студии нашлись эти фрагменты.",
    quotes,
  });
});

api.post("/student/bookings/:booking_id/confirm", requireAuth, withOrg(new Set(["student"])), (req, res) => {
  res.setHeader("Cache-Control", "private, no-store");
  const st = findLinkedStudent(req.org.id, req.user.id);
  if (!st) return res.status(403).json({ detail: "Active student profile is required" });
  const b = bookings.get(req.params.booking_id);
  const sch = b ? schedules.get(b.schedule_id) : null;
  if (!b || !sch || b.student_id !== st.id || sch.organization_id !== req.org.id) {
    return res.status(404).json({ detail: "Booking not found" });
  }
  if (b.status !== "confirmed" || sch.cancelled_at) return res.status(409).json({ detail: "Booking is not confirmed" });
  b.confirmed_at = new Date().toISOString();
  return res.json({ confirmed_at: b.confirmed_at });
});

api.put("/student/bookings/:booking_id/payment", requireAuth, withOrg(new Set(["student"])), (req, res) => {
  res.setHeader("Cache-Control", "private, no-store");
  const st = findLinkedStudent(req.org.id, req.user.id);
  if (!st) return res.status(403).json({ detail: "Active student profile is required" });
  const b = bookings.get(req.params.booking_id);
  const sch = b ? schedules.get(b.schedule_id) : null;
  if (!b || !sch || b.student_id !== st.id || sch.organization_id !== req.org.id) {
    return res.status(404).json({ detail: "Booking not found" });
  }
  if (b.status !== "confirmed" || sch.cancelled_at) return res.status(409).json({ detail: "Booking is not confirmed" });
  const existing = payments.get(b.id);
  if (existing?.status === "paid") return res.status(409).json({ detail: "Payment is already verified" });
  const amount = Number(req.body?.amount_minor);
  if (!Number.isInteger(amount) || amount < 1 || amount > 100_000_000) {
    return res.status(422).json({ detail: "Invalid amount_minor" });
  }
  const rec = { amount_minor: amount, status: "reported", updated_at: new Date().toISOString() };
  payments.set(b.id, rec);
  return res.json(rec);
});

// --- Group work ---
function buildGroupRead(sch, orgId, actorId, applyToBookingId = null) {
  const { config } = getOrCreateSettings(orgId);
  const currentMap = new Map(config.exercises.map((e) => [e.id, e]));
  const originalMap = new Map(sch.exercises.map((e) => [e.id, e]));
  const blockRead = (ex, minutes) => ({
    exercise_id: ex.id,
    title: ex.title,
    minutes,
    intensity: ex.intensity,
  });
  const members = [...bookings.values()]
    .filter((b) => b.schedule_id === sch.id && b.status === "confirmed")
    .map((b) => {
      const st = students.get(b.student_id);
      const prof = st ? healthProfiles.get(st.id) || null : null;
      const details = prof?.details || null;
      const ids = [...new Set(sch.plan.blocks.map((bl) => bl.exercise_id))];
      const frozen = new Map(checkPractice(st, prof, originalMap, ids).map((r) => [r.id, r]));
      const live = new Map(checkPractice(st, prof, currentMap, ids).map((r) => [r.id, r]));
      const warnings = [];
      const proposed = [];
      let changed = false;
      let incomplete = false;
      sch.plan.blocks.forEach((bl, idx) => {
        const src = originalMap.get(bl.exercise_id);
        const oldR = frozen.get(bl.exercise_id);
        const newR = live.get(bl.exercise_id);
        const reasons = [...new Set([...(oldR?.reasons || []), ...(newR?.reasons || [])])];
        if (!reasons.length && src) {
          proposed.push(blockRead(src, bl.minutes));
          return;
        }
        warnings.push(`${idx + 1}. ${src?.title || "Упражнение"}: ${reasons.join(" ")}`);
        if (!st?.is_active || !details || ["pending", "hold"].includes(details.review_level) || !src) {
          incomplete = true;
          return;
        }
        const options = [...currentMap.values()]
          .filter(
            (cand) =>
              cand.id !== src.id &&
              cand.kind === src.kind &&
              cand.group === src.group &&
              INTENSITY[cand.intensity] <= INTENSITY[src.intensity] &&
              exerciseConflicts(cand, details).length === 0,
          )
          .sort((a, b2) => INTENSITY[a.intensity] - INTENSITY[b2.intensity] || a.title.localeCompare(b2.title));
        if (!options.length) {
          incomplete = true;
        } else {
          proposed.push(blockRead(options[0], bl.minutes));
          changed = true;
        }
      });
      const finalProposed = !incomplete && changed ? proposed : null;
      if (applyToBookingId && b.id === applyToBookingId) {
        if (!finalProposed) return { error: "No checked adaptation for this booking" };
        b.adapted_plan = finalProposed;
      }
      return {
        booking_id: b.id,
        code: studentAlias(b.student_id),
        needs_review: incomplete,
        warnings,
        proposed: finalProposed,
        applied: Boolean(b.adapted_plan),
      };
    });
  if (applyToBookingId && members.some((m) => m.error)) {
    return { error: "No checked adaptation for this booking" };
  }
  if (actorId) {
    for (const b of bookings.values()) {
      if (b.schedule_id === sch.id && b.status === "confirmed") {
        healthAudit.push({
          id: crypto.randomUUID(),
          student_id: b.student_id,
          actor_id: actorId,
          actor_name: users.get(actorId)?.full_name || null,
          action: "group_check",
          created_at: new Date().toISOString(),
        });
      }
    }
  }
  return {
    schedule_id: sch.id,
    title: sch.plan.title,
    starts_at: sch.starts_at,
    timezone: sch.timezone,
    room: sch.room,
    blocks: sch.plan.blocks.map((bl) => {
      const ex = originalMap.get(bl.exercise_id) || currentMap.get(bl.exercise_id);
      return blockRead(ex || { id: bl.exercise_id, title: "Упражнение", intensity: "low" }, bl.minutes);
    }),
    members,
  };
}

api.get("/staff/groups/next", requireAuth, withOrg(STUDIO_ROLES), (req, res) => {
  res.setHeader("Cache-Control", "private, no-store");
  if (!requireHealthAccess(req, res)) return undefined;
  const scopedTeacherId = getEffectiveTeacherId(req);
  const nowMs = Date.now();
  const nextSch = [...schedules.values()]
    .filter((s) => {
      if (s.organization_id !== req.org.id || s.cancelled_at) return false;
      if (scopedTeacherId && s.instructor_id !== scopedTeacherId) return false;
      return Date.parse(s.ends_at) > nowMs && Date.parse(s.starts_at) <= nowMs + 7 * 86400_000;
    })
    .sort((a, b) => a.starts_at.localeCompare(b.starts_at))[0];
  if (!nextSch) return res.status(404).json({ detail: "No upcoming group" });
  return res.json(buildGroupRead(nextSch, req.org.id, req.user.id));
});

api.get("/staff/groups/:schedule_id", requireAuth, withOrg(STUDIO_ROLES), (req, res) => {
  res.setHeader("Cache-Control", "private, no-store");
  if (!requireHealthAccess(req, res)) return undefined;
  const sch = schedules.get(req.params.schedule_id);
  if (!sch || sch.organization_id !== req.org.id) return res.status(404).json({ detail: "Schedule not found" });
  const scopedTeacherId = getEffectiveTeacherId(req);
  if (scopedTeacherId && sch.instructor_id !== scopedTeacherId) {
    return res.status(403).json({ detail: "Roster access is restricted" });
  }
  return res.json(buildGroupRead(sch, req.org.id, req.user.id));
});

api.put("/staff/groups/:schedule_id/adaptations/:booking_id", requireAuth, withOrg(STUDIO_ROLES), (req, res) => {
  res.setHeader("Cache-Control", "private, no-store");
  if (!requireHealthAccess(req, res)) return undefined;
  const sch = schedules.get(req.params.schedule_id);
  if (!sch || sch.organization_id !== req.org.id) return res.status(404).json({ detail: "Schedule not found" });
  const scopedTeacherId = getEffectiveTeacherId(req);
  if (scopedTeacherId && sch.instructor_id !== scopedTeacherId) {
    return res.status(403).json({ detail: "Roster access is restricted" });
  }
  const result = buildGroupRead(sch, req.org.id, req.user.id, req.params.booking_id);
  if (result.error) return res.status(409).json({ detail: result.error });
  return res.json(result);
});

api.post("/staff/groups/:schedule_id/draft", requireAuth, withOrg(STUDIO_ROLES), (req, res) => {
  const sch = schedules.get(req.params.schedule_id);
  if (!sch || sch.organization_id !== req.org.id) return res.status(404).json({ detail: "Schedule not found" });
  const { config } = getOrCreateSettings(req.org.id);
  const catalogMap = new Map(config.exercises.map((e) => [e.id, e]));
  const blocks = buildSmartDraft(req.org.id, {
    target_minutes: sch.plan.target_minutes || 60,
    level: "beginner",
    objective: sch.plan.objective,
  }).map((b) => {
    const ex = catalogMap.get(b.exercise_id);
    return {
      exercise_id: b.exercise_id,
      title: ex ? ex.title : "Упражнение",
      minutes: b.minutes,
      intensity: ex ? ex.intensity : "low",
    };
  });
  return res.json(blocks);
});

// --- MAX channel ---
api.get("/max/account", requireAuth, withOrg(null), (req, res) => {
  res.setHeader("Cache-Control", "private, no-store");
  res.json({
    enabled: Boolean(process.env.MAX_BOT_TOKEN),
    linked: maxAccounts.has(`${req.org.id}:${req.user.id}`),
    bot_url: process.env.MAX_BOT_HANDLE ? `https://max.ru/${process.env.MAX_BOT_HANDLE}` : null,
  });
});

api.post("/max/account/code", requireAuth, withOrg(null), (_req, res) => {
  res.status(503).json({ detail: "MAX bot is not configured" });
});

api.delete("/max/account", requireAuth, withOrg(null), (req, res) => {
  maxAccounts.delete(`${req.org.id}:${req.user.id}`);
  maxLinkCodes.delete(`${req.org.id}:${req.user.id}`);
  return res.status(204).end();
});

api.post("/max/webhook", (_req, res) => {
  res.status(404).json({ detail: "MAX bot is not configured" });
});

// --- Payment Schedules (CRM, Trainer Group Summary, Student Personal View) ---
api.get("/payment-schedules", requireAuth, withOrg(STUDIO_ROLES), (req, res) => {
  const scopedTeacherId = getEffectiveTeacherId(req);
  const instructorFilter = req.query.instructor_id ? String(req.query.instructor_id) : null;
  const subPlanFilter = req.query.subscription_plan_id ? String(req.query.subscription_plan_id) : null;
  const teacherStudentIds = scopedTeacherId ? getTeacherStudentIds(req.org.id, scopedTeacherId) : null;
  const studentIdFilter = req.query.student_id ? String(req.query.student_id) : null;
  const rows = [...paymentSchedules.values()]
    .filter((ps) => {
      if (ps.organization_id !== req.org.id) return false;
      if (teacherStudentIds && !teacherStudentIds.has(ps.student_id) && ps.instructor_id !== scopedTeacherId) return false;
      if (studentIdFilter && ps.student_id !== studentIdFilter) return false;
      if (subPlanFilter && ps.subscription_plan_id !== subPlanFilter) return false;
      if (instructorFilter) {
        const effIns =
          ps.instructor_id ||
          (ps.schedule_id ? schedules.get(ps.schedule_id)?.instructor_id : null) ||
          (ps.subscription_plan_id ? subscriptionPlans.get(ps.subscription_plan_id)?.instructor_id : null);
        if (effIns !== instructorFilter) return false;
      }
      return true;
    })
    .map((ps) => serializePaymentSchedule(ps, req.membership.role))
    .sort((a, b) => b.debt_minor - a.debt_minor || b.updated_at.localeCompare(a.updated_at));
  res.json(rows);
});

api.post("/payment-schedules", requireAuth, withOrg(ADMIN_ROLES), (req, res) => {
  const body = req.body || {};
  const st = students.get(body.student_id);
  if (!st || st.organization_id !== req.org.id) return res.status(404).json({ detail: "Student not found" });
  const title = String(body.title || "").trim();
  if (title.length < 2) return res.status(422).json({ detail: "Invalid title" });
  const ps = {
    id: crypto.randomUUID(),
    organization_id: req.org.id,
    student_id: st.id,
    schedule_id: body.schedule_id && schedules.has(body.schedule_id) ? body.schedule_id : null,
    instructor_id: body.instructor_id && users.has(body.instructor_id) ? body.instructor_id : null,
    subscription_plan_id:
      body.subscription_plan_id && subscriptionPlans.has(body.subscription_plan_id)
        ? body.subscription_plan_id
        : null,
    title,
    base_amount_minor: Math.max(0, Math.round(Number(body.base_amount_minor || 0))),
    discount_minor: Math.max(0, Math.round(Number(body.discount_minor || 0))),
    discount_label: body.discount_label ? String(body.discount_label).trim() : null,
    paid_amount_minor: Math.max(0, Math.round(Number(body.paid_amount_minor || 0))),
    due_date: body.due_date || null,
    installments: Array.isArray(body.installments) ? body.installments : [],
    notes: body.notes ? String(body.notes) : null,
    updated_at: new Date().toISOString(),
  };
  paymentSchedules.set(ps.id, ps);
  return res.status(201).json(serializePaymentSchedule(ps, req.membership.role));
});

api.put("/payment-schedules/:id", requireAuth, withOrg(ADMIN_ROLES), (req, res) => {
  const ps = paymentSchedules.get(req.params.id);
  if (!ps || ps.organization_id !== req.org.id) return res.status(404).json({ detail: "Payment schedule not found" });
  const body = req.body || {};
  if (body.title !== undefined) ps.title = String(body.title).trim() || ps.title;
  if (body.base_amount_minor !== undefined) ps.base_amount_minor = Math.max(0, Math.round(Number(body.base_amount_minor || 0)));
  if (body.discount_minor !== undefined) ps.discount_minor = Math.max(0, Math.round(Number(body.discount_minor || 0)));
  if (body.discount_label !== undefined) ps.discount_label = body.discount_label ? String(body.discount_label).trim() : null;
  if (body.paid_amount_minor !== undefined) ps.paid_amount_minor = Math.max(0, Math.round(Number(body.paid_amount_minor || 0)));
  if (body.due_date !== undefined) ps.due_date = body.due_date || null;
  if (Array.isArray(body.installments)) ps.installments = body.installments;
  if (body.notes !== undefined) ps.notes = body.notes ? String(body.notes) : null;
  if (body.schedule_id !== undefined) ps.schedule_id = body.schedule_id || null;
  if (body.instructor_id !== undefined) ps.instructor_id = body.instructor_id || null;
  if (body.subscription_plan_id !== undefined) ps.subscription_plan_id = body.subscription_plan_id || null;
  ps.updated_at = new Date().toISOString();
  return res.json(serializePaymentSchedule(ps, req.membership.role));
});

api.delete("/payment-schedules/:id", requireAuth, withOrg(ADMIN_ROLES), (req, res) => {
  const ps = paymentSchedules.get(req.params.id);
  if (!ps || ps.organization_id !== req.org.id) return res.status(404).json({ detail: "Payment schedule not found" });
  paymentSchedules.delete(ps.id);
  return res.status(204).end();
});

// --- Classic CRM: Subscription Plans (абонементы с описанием по тренерам) ---
function serializeSubscriptionPlan(sp) {
  const ins = sp.instructor_id ? users.get(sp.instructor_id) : null;
  return {
    id: sp.id,
    organization_id: sp.organization_id,
    instructor_id: sp.instructor_id || null,
    instructor_name: ins?.full_name || "Общий поток",
    room: sp.room || null,
    title: sp.title,
    description: sp.description || "",
    sessions_count: Number(sp.sessions_count || 0),
    duration_days: Number(sp.duration_days || 30),
    price_minor: Number(sp.price_minor || 0),
    is_active: Boolean(sp.is_active),
    created_at: sp.created_at || new Date().toISOString(),
    updated_at: sp.updated_at || new Date().toISOString(),
  };
}

api.get("/crm/subscriptions", requireAuth, withOrg(STUDIO_ROLES), (req, res) => {
  const scopedTeacherId = getEffectiveTeacherId(req);
  const instructorFilter = req.query.instructor_id ? String(req.query.instructor_id) : null;
  const rows = [...subscriptionPlans.values()]
    .filter((sp) => {
      if (sp.organization_id !== req.org.id) return false;
      if (scopedTeacherId && sp.instructor_id && sp.instructor_id !== scopedTeacherId) return false;
      if (instructorFilter && sp.instructor_id !== instructorFilter) return false;
      return true;
    })
    .map(serializeSubscriptionPlan)
    .sort((a, b) => a.instructor_name.localeCompare(b.instructor_name, "ru") || a.title.localeCompare(b.title, "ru"));
  return res.json(rows);
});

api.post("/crm/subscriptions", requireAuth, withOrg(ADMIN_ROLES), (req, res) => {
  const body = req.body || {};
  const title = String(body.title || "").trim();
  if (title.length < 2) return res.status(422).json({ detail: "Invalid title" });
  const nowIso = new Date().toISOString();
  const sp = {
    id: crypto.randomUUID(),
    organization_id: req.org.id,
    instructor_id: body.instructor_id && users.has(body.instructor_id) ? body.instructor_id : null,
    room: body.room ? String(body.room).trim() : null,
    title,
    description: String(body.description || "").trim(),
    sessions_count: Math.max(1, Math.round(Number(body.sessions_count || 8))),
    duration_days: Math.max(1, Math.round(Number(body.duration_days || 30))),
    price_minor: Math.max(0, Math.round(Number(body.price_minor || 0))),
    is_active: body.is_active !== false,
    created_at: nowIso,
    updated_at: nowIso,
  };
  subscriptionPlans.set(sp.id, sp);
  return res.status(201).json(serializeSubscriptionPlan(sp));
});

api.put("/crm/subscriptions/:id", requireAuth, withOrg(ADMIN_ROLES), (req, res) => {
  const sp = subscriptionPlans.get(req.params.id);
  if (!sp || sp.organization_id !== req.org.id) return res.status(404).json({ detail: "Subscription plan not found" });
  const body = req.body || {};
  if (body.title !== undefined) sp.title = String(body.title).trim() || sp.title;
  if (body.description !== undefined) sp.description = String(body.description).trim();
  if (body.instructor_id !== undefined) sp.instructor_id = body.instructor_id && users.has(body.instructor_id) ? body.instructor_id : null;
  if (body.room !== undefined) sp.room = body.room ? String(body.room).trim() : null;
  if (body.sessions_count !== undefined) sp.sessions_count = Math.max(1, Math.round(Number(body.sessions_count || 1)));
  if (body.duration_days !== undefined) sp.duration_days = Math.max(1, Math.round(Number(body.duration_days || 1)));
  if (body.price_minor !== undefined) sp.price_minor = Math.max(0, Math.round(Number(body.price_minor || 0)));
  if (body.is_active !== undefined) sp.is_active = Boolean(body.is_active);
  sp.updated_at = new Date().toISOString();
  return res.json(serializeSubscriptionPlan(sp));
});

api.delete("/crm/subscriptions/:id", requireAuth, withOrg(ADMIN_ROLES), (req, res) => {
  const sp = subscriptionPlans.get(req.params.id);
  if (!sp || sp.organization_id !== req.org.id) return res.status(404).json({ detail: "Subscription plan not found" });
  subscriptionPlans.delete(sp.id);
  return res.status(204).end();
});

// --- Classic CRM: Attendance Schedule (график посещений занятий) ---
api.get("/crm/attendance", requireAuth, withOrg(STUDIO_ROLES), (req, res) => {
  const scopedTeacherId = getEffectiveTeacherId(req);
  const instructorFilter = req.query.instructor_id ? String(req.query.instructor_id) : null;
  const rows = [];
  for (const b of bookings.values()) {
    const sch = schedules.get(b.schedule_id);
    if (!sch || sch.organization_id !== req.org.id) continue;
    if (scopedTeacherId && sch.instructor_id !== scopedTeacherId) continue;
    if (instructorFilter && sch.instructor_id !== instructorFilter) continue;
    const st = students.get(b.student_id);
    const ps =
      [...paymentSchedules.values()].find(
        (item) => item.organization_id === req.org.id && item.student_id === b.student_id && (!item.schedule_id || item.schedule_id === sch.id),
      ) ||
      [...paymentSchedules.values()].find(
        (item) => item.organization_id === req.org.id && item.student_id === b.student_id,
      );
    rows.push({
      booking_id: b.id,
      schedule_id: sch.id,
      schedule_title: sch.plan?.title || "Занятие",
      starts_at: sch.starts_at,
      ends_at: sch.ends_at,
      timezone: sch.timezone || "Europe/Moscow",
      room: sch.room,
      instructor_id: sch.instructor_id,
      instructor_name: sch.instructor_name,
      student_id: b.student_id,
      student_name: st ? studentDisplayName(st, req.membership.role) : "Ученик",
      booking_status: b.status,
      attendance: b.attendance || null,
      requested_at: b.requested_at,
      confirmed_at: b.confirmed_at ?? null,
      payment_schedule: ps ? serializePaymentSchedule(ps, req.membership.role) : null,
    });
  }
  rows.sort((a, b) => a.starts_at.localeCompare(b.starts_at) || a.student_name.localeCompare(b.student_name, "ru"));
  return res.json(rows);
});

// --- Classic CRM: Leads & Notes (заявки, этапы, заметки) ---
function serializeCrmLead(ld) {
  const ins = ld.instructor_id ? users.get(ld.instructor_id) : null;
  const sp = ld.subscription_plan_id ? subscriptionPlans.get(ld.subscription_plan_id) : null;
  return {
    id: ld.id,
    organization_id: ld.organization_id,
    instructor_id: ld.instructor_id || null,
    instructor_name: ins?.full_name || "Общий поток",
    student_id: ld.student_id || null,
    subscription_plan_id: ld.subscription_plan_id || null,
    subscription_title: sp?.title || null,
    full_name: ld.full_name,
    contact: ld.contact || "",
    stage: ld.stage || "new",
    notes: ld.notes || null,
    next_contact_date: ld.next_contact_date || null,
    updated_at: ld.updated_at || new Date().toISOString(),
  };
}

api.get("/crm/leads", requireAuth, withOrg(STUDIO_ROLES), (req, res) => {
  const scopedTeacherId = getEffectiveTeacherId(req);
  const instructorFilter = req.query.instructor_id ? String(req.query.instructor_id) : null;
  const rows = [...crmLeads.values()]
    .filter((ld) => {
      if (ld.organization_id !== req.org.id) return false;
      if (scopedTeacherId && ld.instructor_id !== scopedTeacherId) return false;
      if (instructorFilter && ld.instructor_id !== instructorFilter) return false;
      return true;
    })
    .map(serializeCrmLead)
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  return res.json(rows);
});

api.post("/crm/leads", requireAuth, withOrg(ADMIN_ROLES), (req, res) => {
  const body = req.body || {};
  const fullName = String(body.full_name || "").trim();
  if (fullName.length < 2) return res.status(422).json({ detail: "Invalid full_name" });
  const stage = ["new", "trial", "active", "paused"].includes(body.stage) ? body.stage : "new";
  const ld = {
    id: crypto.randomUUID(),
    organization_id: req.org.id,
    instructor_id: body.instructor_id && users.has(body.instructor_id) ? body.instructor_id : null,
    student_id: body.student_id && students.has(body.student_id) ? body.student_id : null,
    subscription_plan_id:
      body.subscription_plan_id && subscriptionPlans.has(body.subscription_plan_id)
        ? body.subscription_plan_id
        : null,
    full_name: fullName,
    contact: String(body.contact || "").trim(),
    stage,
    notes: body.notes ? String(body.notes).trim() : null,
    next_contact_date: body.next_contact_date || null,
    updated_at: new Date().toISOString(),
  };
  crmLeads.set(ld.id, ld);
  return res.status(201).json(serializeCrmLead(ld));
});

api.put("/crm/leads/:id", requireAuth, withOrg(ADMIN_ROLES), (req, res) => {
  const ld = crmLeads.get(req.params.id);
  if (!ld || ld.organization_id !== req.org.id) return res.status(404).json({ detail: "Lead not found" });
  const body = req.body || {};
  if (body.full_name !== undefined) ld.full_name = String(body.full_name).trim() || ld.full_name;
  if (body.contact !== undefined) ld.contact = String(body.contact).trim();
  if (body.stage !== undefined && ["new", "trial", "active", "paused"].includes(body.stage)) ld.stage = body.stage;
  if (body.instructor_id !== undefined) ld.instructor_id = body.instructor_id && users.has(body.instructor_id) ? body.instructor_id : null;
  if (body.subscription_plan_id !== undefined) ld.subscription_plan_id = body.subscription_plan_id && subscriptionPlans.has(body.subscription_plan_id) ? body.subscription_plan_id : null;
  if (body.student_id !== undefined) ld.student_id = body.student_id && students.has(body.student_id) ? body.student_id : null;
  if (body.notes !== undefined) ld.notes = body.notes ? String(body.notes).trim() : null;
  if (body.next_contact_date !== undefined) ld.next_contact_date = body.next_contact_date || null;
  ld.updated_at = new Date().toISOString();
  return res.json(serializeCrmLead(ld));
});

api.delete("/crm/leads/:id", requireAuth, withOrg(ADMIN_ROLES), (req, res) => {
  const ld = crmLeads.get(req.params.id);
  if (!ld || ld.organization_id !== req.org.id) return res.status(404).json({ detail: "Lead not found" });
  crmLeads.delete(ld.id);
  return res.status(204).end();
});

api.get("/schedules/:schedule_id/payment-summary", requireAuth, withOrg(STUDIO_ROLES), (req, res) => {
  const s = schedules.get(req.params.schedule_id);
  if (!s || s.organization_id !== req.org.id) return res.status(404).json({ detail: "Schedule not found" });
  const scopedTeacherId = getEffectiveTeacherId(req);
  if (scopedTeacherId && s.instructor_id !== scopedTeacherId) {
    return res.status(403).json({ detail: "Roster access is restricted" });
  }
  const activeStudentIds = new Set(
    [...bookings.values()]
      .filter((b) => b.schedule_id === s.id && b.status !== "cancelled")
      .map((b) => b.student_id),
  );
  const items = [];
  const seenStudents = new Set();
  for (const ps of paymentSchedules.values()) {
    if (ps.organization_id !== req.org.id) continue;
    if (!activeStudentIds.has(ps.student_id)) continue;
    if (ps.schedule_id && ps.schedule_id !== s.id) continue;
    seenStudents.add(ps.student_id);
    items.push(serializePaymentSchedule(ps, req.membership.role));
  }
  // Include fallback schedules for booked students if their schedule wasn't explicitly bound
  for (const stId of activeStudentIds) {
    if (seenStudents.has(stId)) continue;
    const fallback = [...paymentSchedules.values()].find(
      (ps) => ps.organization_id === req.org.id && ps.student_id === stId,
    );
    if (fallback) items.push(serializePaymentSchedule(fallback, req.membership.role));
  }
  const totalExpected = items.reduce((acc, i) => acc + i.net_amount_minor, 0);
  const totalDiscount = items.reduce((acc, i) => acc + i.discount_minor, 0);
  const totalPaid = items.reduce((acc, i) => acc + i.paid_amount_minor, 0);
  const totalDebt = items.reduce((acc, i) => acc + i.debt_minor, 0);
  const paidCount = items.filter((i) => i.debt_minor === 0 && i.net_amount_minor > 0).length;
  const debtCount = items.filter((i) => i.debt_minor > 0).length;
  return res.json({
    schedule_id: s.id,
    total_expected_minor: totalExpected,
    total_discount_minor: totalDiscount,
    total_paid_minor: totalPaid,
    total_debt_minor: totalDebt,
    paid_count: paidCount,
    debt_count: debtCount,
    items: items.sort((a, b) => b.debt_minor - a.debt_minor),
  });
});

api.get("/student/payment-schedules", requireAuth, withOrg(new Set(["student"])), (req, res) => {
  res.setHeader("Cache-Control", "private, no-store");
  const st = findLinkedStudent(req.org.id, req.user.id);
  if (!st) return res.status(403).json({ detail: "Active student profile is required" });
  const rows = [...paymentSchedules.values()]
    .filter((ps) => ps.organization_id === req.org.id && ps.student_id === st.id)
    .map((ps) => serializePaymentSchedule(ps, "owner"));
  return res.json(rows);
});

// --- Admin Business Summary & RAG bulk re-index ---
api.get("/studio/business-summary", requireAuth, withOrg(ADMIN_ROLES), (req, res) => {
  const orgId = req.org.id;
  const orgStudents = [...students.values()].filter((s) => s.organization_id === orgId);
  const orgSchedules = [...schedules.values()].filter((s) => s.organization_id === orgId && !s.cancelled_at);
  const orgPs = [...paymentSchedules.values()]
    .filter((ps) => ps.organization_id === orgId)
    .map((ps) => serializePaymentSchedule(ps, "owner"));

  const totalExpected = orgPs.reduce((acc, i) => acc + i.net_amount_minor, 0);
  const totalDiscount = orgPs.reduce((acc, i) => acc + i.discount_minor, 0);
  const totalPaid = orgPs.reduce((acc, i) => acc + i.paid_amount_minor, 0);
  const totalDebt = orgPs.reduce((acc, i) => acc + i.debt_minor, 0);

  let reportedCount = 0;
  let presentCount = 0;
  let markedCount = 0;
  let confirmedTotal = 0;
  let capacityTotal = 0;
  for (const s of orgSchedules) {
    capacityTotal += s.capacity || 0;
    for (const b of bookings.values()) {
      if (b.schedule_id !== s.id) continue;
      if (b.status === "confirmed") confirmedTotal += 1;
      if (b.attendance === "present") {
        presentCount += 1;
        markedCount += 1;
      } else if (b.attendance === "absent") {
        markedCount += 1;
      }
      if (payments.get(b.id)?.status === "reported") reportedCount += 1;
    }
  }

  const instructorMap = new Map();
  for (const m of memberships.values()) {
    if (m.organization_id !== orgId || !STUDIO_ROLES.has(m.role)) continue;
    const u = users.get(m.user_id);
    if (!u) continue;
    const stIds = getTeacherStudentIds(orgId, u.id);
    const classesCount = orgSchedules.filter((s) => s.instructor_id === u.id).length;
    let paidMinor = 0;
    let debtMinor = 0;
    for (const ps of orgPs) {
      if (stIds.has(ps.student_id)) {
        paidMinor += ps.paid_amount_minor;
        debtMinor += ps.debt_minor;
      }
    }
    instructorMap.set(u.id, {
      id: u.id,
      name: u.full_name,
      classes_count: classesCount,
      students_count: stIds.size,
      paid_minor: paidMinor,
      debt_minor: debtMinor,
    });
  }

  const orgSources = [...knowledgeSources.values()].filter((s) => s.organization_id === orgId);
  const orgChunks = [...knowledgeChunks.values()].filter((c) => c.organization_id === orgId);

  return res.json({
    total_expected_minor: totalExpected,
    total_discount_minor: totalDiscount,
    total_paid_minor: totalPaid,
    total_debt_minor: totalDebt,
    reported_payments_count: reportedCount,
    active_students: orgStudents.filter((s) => s.is_active).length,
    total_students: orgStudents.length,
    upcoming_classes: orgSchedules.filter((s) => Date.parse(s.ends_at) > Date.now()).length,
    attendance_rate: markedCount > 0 ? Math.round((presentCount / markedCount) * 100) : 0,
    avg_fill_rate: capacityTotal > 0 ? Math.round((confirmedTotal / capacityTotal) * 100) : 0,
    instructors: [...instructorMap.values()],
    rag: {
      total_sources: orgSources.length,
      indexed_sources: orgSources.filter((s) => s.status === "indexed").length,
      student_visible_sources: orgSources.filter((s) => s.student_visible).length,
      total_chunks: orgChunks.length,
    },
  });
});

api.post("/studio/rag/reindex-all", requireAuth, withOrg(ADMIN_ROLES), (req, res) => {
  const orgSources = [...knowledgeSources.values()].filter((s) => s.organization_id === req.org.id);
  let totalChunks = 0;
  for (const src of orgSources) {
    indexSource(src, src.raw_content || "");
  }
  for (const c of knowledgeChunks.values()) {
    if (c.organization_id === req.org.id) totalChunks += 1;
  }
  return res.json({ reindexed: orgSources.length, total_chunks: totalChunks });
});

api.use((_req, res) => {
  res.status(501).json({ detail: "Not yet migrated" });
});

app.use(API_PREFIX, api);

// Multer & API error handler
app.use((err, _req, res, _next) => {
  if (err && err.code === "LIMIT_FILE_SIZE") {
    return res.status(413).json({ detail: "File is too large" });
  }
  console.error("[YogaOS server error]", err);
  return res.status(500).json({ detail: "Internal server error" });
});

async function start() {
  if (!isProd) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true, ws: HOST ? { host: HOST } : undefined },
      appType: "spa",
    });
    app.use(vite.middlewares);
    app.use("*", async (req, res, next) => {
      if (req.originalUrl.startsWith(API_PREFIX) || req.originalUrl === "/health") return next();
      try {
        const template = fs.readFileSync(path.resolve(__dirname, "index.html"), "utf-8");
        const html = await vite.transformIndexHtml(req.originalUrl, template);
        res.status(200).set({ "Content-Type": "text/html; charset=utf-8" }).end(html);
      } catch (e) {
        vite.ssrFixStacktrace(e);
        next(e);
      }
    });
  } else {
    const distDir = path.resolve(__dirname, "dist");
    app.use(express.static(distDir));
    app.get("*", (_req, res) => {
      res.sendFile(path.join(distDir, "index.html"));
    });
  }

  const bindHost = HOST || "0.0.0.0";
  app.listen(PORT, bindHost, () => {
    console.log(`YogaOS server listening on http://${bindHost}:${PORT}/ (${isProd ? "production" : "development"})`);
  });
}

start().catch((err) => {
  console.error("Failed to start YogaOS server:", err);
  process.exit(1);
});
