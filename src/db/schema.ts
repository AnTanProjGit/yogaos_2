import { relations } from "drizzle-orm";
import {
  boolean,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

export const users = pgTable("users", {
  id: text("id").primaryKey(),
  uid: text("uid").unique(),
  email: text("email").notNull().unique(),
  fullName: text("full_name").notNull(),
  passwordHash: text("password_hash"),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const organizations = pgTable("organizations", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const memberships = pgTable(
  "memberships",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .references(() => organizations.id, { onDelete: "cascade" })
      .notNull(),
    userId: text("user_id")
      .references(() => users.id, { onDelete: "cascade" })
      .notNull(),
    role: text("role").notNull(),
  },
  (table) => [uniqueIndex("memberships_org_user_idx").on(table.organizationId, table.userId)],
);

export const studioSettings = pgTable("studio_settings", {
  organizationId: text("organization_id")
    .primaryKey()
    .references(() => organizations.id, { onDelete: "cascade" }),
  version: integer("version").notNull().default(1),
  config: jsonb("config").notNull(),
  usage: jsonb("usage").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const students = pgTable("students", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id")
    .references(() => organizations.id, { onDelete: "cascade" })
    .notNull(),
  userId: text("user_id").references(() => users.id, { onDelete: "set null" }),
  fullName: text("full_name").notNull(),
  email: text("email"),
  phone: text("phone"),
  notes: text("notes"),
  isActive: boolean("is_active").notNull().default(true),
  anonymizedAt: timestamp("anonymized_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const healthProfiles = pgTable("health_profiles", {
  studentId: text("student_id")
    .primaryKey()
    .references(() => students.id, { onDelete: "cascade" }),
  version: text("version").notNull(),
  consentRecordedAt: timestamp("consent_recorded_at", { withTimezone: true }).notNull(),
  consentVersion: text("consent_version").notNull().default("v1"),
  details: jsonb("details").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const healthAudit = pgTable("health_audit", {
  id: text("id").primaryKey(),
  studentId: text("student_id")
    .references(() => students.id, { onDelete: "cascade" })
    .notNull(),
  actorId: text("actor_id"),
  actorName: text("actor_name"),
  action: text("action").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const classPlans = pgTable("class_plans", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id")
    .references(() => organizations.id, { onDelete: "cascade" })
    .notNull(),
  title: text("title").notNull(),
  objective: text("objective").notNull().default(""),
  targetMinutes: integer("target_minutes").notNull().default(60),
  isTemplate: boolean("is_template").notNull().default(false),
  version: integer("version").notNull().default(1),
  blocks: jsonb("blocks").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const classAssignments = pgTable("class_assignments", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id")
    .references(() => organizations.id, { onDelete: "cascade" })
    .notNull(),
  studentId: text("student_id")
    .references(() => students.id, { onDelete: "cascade" })
    .notNull(),
  classId: text("class_id").notNull(),
  classVersion: integer("class_version").notNull().default(1),
  title: text("title").notNull(),
  plan: jsonb("plan").notNull(),
  exercises: jsonb("exercises").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const schedules = pgTable("schedules", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id")
    .references(() => organizations.id, { onDelete: "cascade" })
    .notNull(),
  seriesId: text("series_id"),
  classId: text("class_id").notNull(),
  classVersion: integer("class_version").notNull().default(1),
  instructorId: text("instructor_id"),
  instructorName: text("instructor_name").notNull(),
  room: text("room").notNull(),
  roomKey: text("room_key").notNull(),
  timezone: text("timezone").notNull().default("Europe/Moscow"),
  startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
  endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
  capacity: integer("capacity").notNull().default(12),
  waitlistEnabled: boolean("waitlist_enabled").notNull().default(true),
  cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
  plan: jsonb("plan").notNull(),
  exercises: jsonb("exercises").notNull(),
});

export const bookings = pgTable(
  "bookings",
  {
    id: text("id").primaryKey(),
    scheduleId: text("schedule_id")
      .references(() => schedules.id, { onDelete: "cascade" })
      .notNull(),
    studentId: text("student_id")
      .references(() => students.id, { onDelete: "cascade" })
      .notNull(),
    status: text("status").notNull(),
    attendance: text("attendance"),
    requestedAt: timestamp("requested_at", { withTimezone: true }).defaultNow().notNull(),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
    adaptedPlan: jsonb("adapted_plan"),
  },
  (table) => [uniqueIndex("bookings_schedule_student_idx").on(table.scheduleId, table.studentId)],
);

export const payments = pgTable("payments", {
  bookingId: text("booking_id")
    .primaryKey()
    .references(() => bookings.id, { onDelete: "cascade" }),
  amountMinor: integer("amount_minor").notNull(),
  status: text("status").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const subscriptionPlans = pgTable("subscription_plans", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id")
    .references(() => organizations.id, { onDelete: "cascade" })
    .notNull(),
  instructorId: text("instructor_id").references(() => users.id, { onDelete: "set null" }),
  room: text("room"),
  title: text("title").notNull(),
  description: text("description").notNull().default(""),
  sessionsCount: integer("sessions_count").notNull().default(8),
  durationDays: integer("duration_days").notNull().default(30),
  priceMinor: integer("price_minor").notNull().default(0),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const crmLeads = pgTable("crm_leads", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id")
    .references(() => organizations.id, { onDelete: "cascade" })
    .notNull(),
  instructorId: text("instructor_id").references(() => users.id, { onDelete: "set null" }),
  studentId: text("student_id").references(() => students.id, { onDelete: "set null" }),
  subscriptionPlanId: text("subscription_plan_id").references(() => subscriptionPlans.id, {
    onDelete: "set null",
  }),
  fullName: text("full_name").notNull(),
  contact: text("contact").notNull().default(""),
  stage: text("stage").notNull().default("new"),
  notes: text("notes"),
  nextContactDate: timestamp("next_contact_date", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const paymentSchedules = pgTable("payment_schedules", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id")
    .references(() => organizations.id, { onDelete: "cascade" })
    .notNull(),
  studentId: text("student_id")
    .references(() => students.id, { onDelete: "cascade" })
    .notNull(),
  scheduleId: text("schedule_id").references(() => schedules.id, { onDelete: "set null" }),
  instructorId: text("instructor_id").references(() => users.id, { onDelete: "set null" }),
  subscriptionPlanId: text("subscription_plan_id").references(() => subscriptionPlans.id, {
    onDelete: "set null",
  }),
  title: text("title").notNull(),
  baseAmountMinor: integer("base_amount_minor").notNull().default(0),
  discountMinor: integer("discount_minor").notNull().default(0),
  discountLabel: text("discount_label"),
  paidAmountMinor: integer("paid_amount_minor").notNull().default(0),
  dueDate: timestamp("due_date", { withTimezone: true }),
  installments: jsonb("installments").notNull().default([]),
  notes: text("notes"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const knowledgeSources = pgTable("knowledge_sources", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id")
    .references(() => organizations.id, { onDelete: "cascade" })
    .notNull(),
  title: text("title").notNull(),
  sourceType: text("source_type").notNull(),
  status: text("status").notNull().default("indexed"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  indexedAt: timestamp("indexed_at", { withTimezone: true }),
  processingError: text("processing_error"),
  studentVisible: boolean("student_visible").notNull().default(false),
  context: text("context"),
  rawContent: text("raw_content").notNull().default(""),
});

export const knowledgeChunks = pgTable("knowledge_chunks", {
  id: text("id").primaryKey(),
  sourceId: text("source_id")
    .references(() => knowledgeSources.id, { onDelete: "cascade" })
    .notNull(),
  organizationId: text("organization_id")
    .references(() => organizations.id, { onDelete: "cascade" })
    .notNull(),
  chunkIndex: integer("chunk_index").notNull(),
  content: text("content").notNull(),
});

export const aiRequests = pgTable("ai_requests", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id")
    .references(() => organizations.id, { onDelete: "cascade" })
    .notNull(),
  userId: text("user_id")
    .references(() => users.id, { onDelete: "cascade" })
    .notNull(),
  question: text("question").notNull(),
  result: jsonb("result").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const usersRelations = relations(users, ({ many }) => ({
  memberships: many(memberships),
}));

export const organizationsRelations = relations(organizations, ({ many }) => ({
  memberships: many(memberships),
  students: many(students),
  classPlans: many(classPlans),
  schedules: many(schedules),
  knowledgeSources: many(knowledgeSources),
}));

export const knowledgeSourcesRelations = relations(knowledgeSources, ({ many }) => ({
  chunks: many(knowledgeChunks),
}));

export const knowledgeChunksRelations = relations(knowledgeChunks, ({ one }) => ({
  source: one(knowledgeSources, {
    fields: [knowledgeChunks.sourceId],
    references: [knowledgeSources.id],
  }),
}));
