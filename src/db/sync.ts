import { notInArray } from "drizzle-orm";
import { db, isPostgresConfigured } from "./index.ts";
import {
  aiRequests,
  bookings,
  classAssignments,
  classPlans,
  crmLeads,
  healthAudit,
  healthProfiles,
  knowledgeChunks,
  knowledgeSources,
  memberships,
  organizations,
  payments,
  paymentSchedules,
  schedules,
  students,
  studioSettings,
  subscriptionPlans,
  users,
} from "./schema.ts";

export interface YogaState {
  users: Map<string, any>;
  organizations: Map<string, any>;
  memberships: Map<string, any>;
  settingsStore: Map<string, any>;
  students: Map<string, any>;
  healthProfiles: Map<string, any>;
  healthAudit: any[];
  classes: Map<string, any>;
  classAssignments: Map<string, any>;
  schedules: Map<string, any>;
  bookings: Map<string, any>;
  payments: Map<string, any>;
  subscriptionPlans: Map<string, any>;
  crmLeads: Map<string, any>;
  paymentSchedules: Map<string, any>;
  knowledgeSources: Map<string, any>;
  knowledgeChunks: Map<string, any>;
  aiRequests: Map<string, any>;
}

let hydrated = false;
let hydratePromise: Promise<void> | null = null;
let writeQueue: Promise<void> = Promise.resolve();

function toIso(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  if (typeof value === "string") return value;
  return value.toISOString();
}

function toDate(value: Date | string | null | undefined): Date | null {
  if (!value) return null;
  return value instanceof Date ? value : new Date(value);
}

async function runPersist(state: YogaState): Promise<void> {
  if (!isPostgresConfigured()) return;

  await db.transaction(async (tx) => {
    // Upsert in FK dependency order
    for (const u of state.users.values()) {
      await tx
        .insert(users)
        .values({
          id: u.id,
          uid: u.uid ?? null,
          email: String(u.email).toLowerCase(),
          fullName: u.full_name,
          passwordHash: u.password_hash ?? null,
          isActive: Boolean(u.is_active),
        })
        .onConflictDoUpdate({
          target: users.id,
          set: {
            uid: u.uid ?? null,
            email: String(u.email).toLowerCase(),
            fullName: u.full_name,
            passwordHash: u.password_hash ?? null,
            isActive: Boolean(u.is_active),
          },
        });
    }

    for (const o of state.organizations.values()) {
      await tx
        .insert(organizations)
        .values({
          id: o.id,
          name: o.name,
          slug: o.slug,
          createdAt: toDate(o.created_at) ?? new Date(),
        })
        .onConflictDoUpdate({
          target: organizations.id,
          set: { name: o.name, slug: o.slug },
        });
    }

    for (const m of state.memberships.values()) {
      await tx
        .insert(memberships)
        .values({
          id: m.id,
          organizationId: m.organization_id,
          userId: m.user_id,
          role: m.role,
        })
        .onConflictDoUpdate({
          target: memberships.id,
          set: { role: m.role },
        });
    }

    for (const [orgId, rec] of state.settingsStore.entries()) {
      await tx
        .insert(studioSettings)
        .values({
          organizationId: orgId,
          version: rec.version,
          config: rec.config,
          usage: rec.usage,
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: studioSettings.organizationId,
          set: {
            version: rec.version,
            config: rec.config,
            usage: rec.usage,
            updatedAt: new Date(),
          },
        });
    }

    for (const s of state.students.values()) {
      await tx
        .insert(students)
        .values({
          id: s.id,
          organizationId: s.organization_id,
          userId: s.user_id ?? null,
          fullName: s.full_name,
          email: s.email ?? null,
          phone: s.phone ?? null,
          notes: s.notes ?? null,
          isActive: Boolean(s.is_active),
          anonymizedAt: toDate(s.anonymized_at),
          createdAt: toDate(s.created_at) ?? new Date(),
        })
        .onConflictDoUpdate({
          target: students.id,
          set: {
            userId: s.user_id ?? null,
            fullName: s.full_name,
            email: s.email ?? null,
            phone: s.phone ?? null,
            notes: s.notes ?? null,
            isActive: Boolean(s.is_active),
            anonymizedAt: toDate(s.anonymized_at),
          },
        });
    }

    const hpIds = [...state.healthProfiles.keys()];
    if (hpIds.length > 0) {
      await tx.delete(healthProfiles).where(notInArray(healthProfiles.studentId, hpIds));
    } else {
      await tx.delete(healthProfiles);
    }
    for (const [studentId, hp] of state.healthProfiles.entries()) {
      await tx
        .insert(healthProfiles)
        .values({
          studentId,
          version: hp.version,
          consentRecordedAt: toDate(hp.consent_recorded_at) ?? new Date(),
          consentVersion: hp.consent_version || "v1",
          details: hp.details,
          updatedAt: toDate(hp.updated_at) ?? new Date(),
        })
        .onConflictDoUpdate({
          target: healthProfiles.studentId,
          set: {
            version: hp.version,
            consentRecordedAt: toDate(hp.consent_recorded_at) ?? new Date(),
            consentVersion: hp.consent_version || "v1",
            details: hp.details,
            updatedAt: toDate(hp.updated_at) ?? new Date(),
          },
        });
    }

    for (const a of state.healthAudit) {
      await tx
        .insert(healthAudit)
        .values({
          id: a.id,
          studentId: a.student_id,
          actorId: a.actor_id ?? null,
          actorName: a.actor_name ?? null,
          action: a.action,
          createdAt: toDate(a.created_at) ?? new Date(),
        })
        .onConflictDoNothing({ target: healthAudit.id });
    }

    for (const c of state.classes.values()) {
      await tx
        .insert(classPlans)
        .values({
          id: c.id,
          organizationId: c.organization_id,
          title: c.title,
          objective: c.objective || "",
          targetMinutes: c.target_minutes || 60,
          isTemplate: Boolean(c.is_template),
          version: c.version || 1,
          blocks: c.blocks || [],
          updatedAt: toDate(c.updated_at) ?? new Date(),
        })
        .onConflictDoUpdate({
          target: classPlans.id,
          set: {
            title: c.title,
            objective: c.objective || "",
            targetMinutes: c.target_minutes || 60,
            isTemplate: Boolean(c.is_template),
            version: c.version || 1,
            blocks: c.blocks || [],
            updatedAt: toDate(c.updated_at) ?? new Date(),
          },
        });
    }

    for (const a of state.classAssignments.values()) {
      await tx
        .insert(classAssignments)
        .values({
          id: a.id,
          organizationId: a.organization_id,
          studentId: a.student_id,
          classId: a.class_id,
          classVersion: a.class_version || 1,
          title: a.title,
          plan: a.plan,
          exercises: a.exercises,
          createdAt: toDate(a.created_at) ?? new Date(),
        })
        .onConflictDoNothing({ target: classAssignments.id });
    }

    for (const s of state.schedules.values()) {
      await tx
        .insert(schedules)
        .values({
          id: s.id,
          organizationId: s.organization_id,
          seriesId: s.series_id ?? null,
          classId: s.class_id,
          classVersion: s.class_version || 1,
          instructorId: s.instructor_id ?? null,
          instructorName: s.instructor_name,
          room: s.room,
          roomKey: s.room_key,
          timezone: s.timezone || "Europe/Moscow",
          startsAt: toDate(s.starts_at) ?? new Date(),
          endsAt: toDate(s.ends_at) ?? new Date(),
          capacity: s.capacity || 12,
          waitlistEnabled: Boolean(s.waitlist_enabled),
          cancelledAt: toDate(s.cancelled_at),
          plan: s.plan,
          exercises: s.exercises,
        })
        .onConflictDoUpdate({
          target: schedules.id,
          set: {
            cancelledAt: toDate(s.cancelled_at),
            instructorId: s.instructor_id ?? null,
            instructorName: s.instructor_name,
            room: s.room,
            roomKey: s.room_key,
            capacity: s.capacity || 12,
            waitlistEnabled: Boolean(s.waitlist_enabled),
          },
        });
    }

    for (const b of state.bookings.values()) {
      await tx
        .insert(bookings)
        .values({
          id: b.id,
          scheduleId: b.schedule_id,
          studentId: b.student_id,
          status: b.status,
          attendance: b.attendance ?? null,
          requestedAt: toDate(b.requested_at) ?? new Date(),
          confirmedAt: toDate(b.confirmed_at),
          adaptedPlan: b.adapted_plan ?? null,
        })
        .onConflictDoUpdate({
          target: bookings.id,
          set: {
            status: b.status,
            attendance: b.attendance ?? null,
            confirmedAt: toDate(b.confirmed_at),
            adaptedPlan: b.adapted_plan ?? null,
          },
        });
    }

    for (const [bookingId, p] of state.payments.entries()) {
      await tx
        .insert(payments)
        .values({
          bookingId,
          amountMinor: p.amount_minor,
          status: p.status,
          updatedAt: toDate(p.updated_at) ?? new Date(),
        })
        .onConflictDoUpdate({
          target: payments.bookingId,
          set: {
            amountMinor: p.amount_minor,
            status: p.status,
            updatedAt: toDate(p.updated_at) ?? new Date(),
          },
        });
    }

    for (const sp of state.subscriptionPlans.values()) {
      await tx
        .insert(subscriptionPlans)
        .values({
          id: sp.id,
          organizationId: sp.organization_id,
          instructorId: sp.instructor_id ?? null,
          room: sp.room ?? null,
          title: sp.title,
          description: sp.description || "",
          sessionsCount: sp.sessions_count ?? 8,
          durationDays: sp.duration_days ?? 30,
          priceMinor: sp.price_minor ?? 0,
          isActive: Boolean(sp.is_active ?? true),
          createdAt: toDate(sp.created_at) ?? new Date(),
          updatedAt: toDate(sp.updated_at) ?? new Date(),
        })
        .onConflictDoUpdate({
          target: subscriptionPlans.id,
          set: {
            instructorId: sp.instructor_id ?? null,
            room: sp.room ?? null,
            title: sp.title,
            description: sp.description || "",
            sessionsCount: sp.sessions_count ?? 8,
            durationDays: sp.duration_days ?? 30,
            priceMinor: sp.price_minor ?? 0,
            isActive: Boolean(sp.is_active ?? true),
            updatedAt: toDate(sp.updated_at) ?? new Date(),
          },
        });
    }

    const psIds = [...state.paymentSchedules.keys()];
    if (psIds.length > 0) {
      await tx.delete(paymentSchedules).where(notInArray(paymentSchedules.id, psIds));
    } else {
      await tx.delete(paymentSchedules);
    }
    for (const ps of state.paymentSchedules.values()) {
      await tx
        .insert(paymentSchedules)
        .values({
          id: ps.id,
          organizationId: ps.organization_id,
          studentId: ps.student_id,
          scheduleId: ps.schedule_id ?? null,
          instructorId: ps.instructor_id ?? null,
          subscriptionPlanId: ps.subscription_plan_id ?? null,
          title: ps.title,
          baseAmountMinor: ps.base_amount_minor ?? 0,
          discountMinor: ps.discount_minor ?? 0,
          discountLabel: ps.discount_label ?? null,
          paidAmountMinor: ps.paid_amount_minor ?? 0,
          dueDate: toDate(ps.due_date),
          installments: ps.installments ?? [],
          notes: ps.notes ?? null,
          updatedAt: toDate(ps.updated_at) ?? new Date(),
        })
        .onConflictDoUpdate({
          target: paymentSchedules.id,
          set: {
            scheduleId: ps.schedule_id ?? null,
            instructorId: ps.instructor_id ?? null,
            subscriptionPlanId: ps.subscription_plan_id ?? null,
            title: ps.title,
            baseAmountMinor: ps.base_amount_minor ?? 0,
            discountMinor: ps.discount_minor ?? 0,
            discountLabel: ps.discount_label ?? null,
            paidAmountMinor: ps.paid_amount_minor ?? 0,
            dueDate: toDate(ps.due_date),
            installments: ps.installments ?? [],
            notes: ps.notes ?? null,
            updatedAt: toDate(ps.updated_at) ?? new Date(),
          },
        });
    }

    const leadIds = [...state.crmLeads.keys()];
    if (leadIds.length > 0) {
      await tx.delete(crmLeads).where(notInArray(crmLeads.id, leadIds));
    } else {
      await tx.delete(crmLeads);
    }
    for (const ld of state.crmLeads.values()) {
      await tx
        .insert(crmLeads)
        .values({
          id: ld.id,
          organizationId: ld.organization_id,
          instructorId: ld.instructor_id ?? null,
          studentId: ld.student_id ?? null,
          subscriptionPlanId: ld.subscription_plan_id ?? null,
          fullName: ld.full_name,
          contact: ld.contact || "",
          stage: ld.stage || "new",
          notes: ld.notes ?? null,
          nextContactDate: toDate(ld.next_contact_date),
          updatedAt: toDate(ld.updated_at) ?? new Date(),
        })
        .onConflictDoUpdate({
          target: crmLeads.id,
          set: {
            instructorId: ld.instructor_id ?? null,
            studentId: ld.student_id ?? null,
            subscriptionPlanId: ld.subscription_plan_id ?? null,
            fullName: ld.full_name,
            contact: ld.contact || "",
            stage: ld.stage || "new",
            notes: ld.notes ?? null,
            nextContactDate: toDate(ld.next_contact_date),
            updatedAt: toDate(ld.updated_at) ?? new Date(),
          },
        });
    }

    const spIds = [...state.subscriptionPlans.keys()];
    if (spIds.length > 0) {
      await tx.delete(subscriptionPlans).where(notInArray(subscriptionPlans.id, spIds));
    } else {
      await tx.delete(subscriptionPlans);
    }

    for (const src of state.knowledgeSources.values()) {
      await tx
        .insert(knowledgeSources)
        .values({
          id: src.id,
          organizationId: src.organization_id,
          title: src.title,
          sourceType: src.source_type,
          status: src.status,
          createdAt: toDate(src.created_at) ?? new Date(),
          indexedAt: toDate(src.indexed_at),
          processingError: src.processing_error ?? null,
          studentVisible: Boolean(src.student_visible),
          context: src.context ?? null,
          rawContent: src.raw_content || "",
        })
        .onConflictDoUpdate({
          target: knowledgeSources.id,
          set: {
            title: src.title,
            status: src.status,
            indexedAt: toDate(src.indexed_at),
            processingError: src.processing_error ?? null,
            studentVisible: Boolean(src.student_visible),
            context: src.context ?? null,
            rawContent: src.raw_content || "",
          },
        });
    }

    const chunkIds = [...state.knowledgeChunks.keys()];
    if (chunkIds.length > 0) {
      await tx.delete(knowledgeChunks).where(notInArray(knowledgeChunks.id, chunkIds));
    } else {
      await tx.delete(knowledgeChunks);
    }
    for (const ch of state.knowledgeChunks.values()) {
      await tx
        .insert(knowledgeChunks)
        .values({
          id: ch.id,
          sourceId: ch.source_id,
          organizationId: ch.organization_id,
          chunkIndex: ch.chunk_index,
          content: ch.content,
        })
        .onConflictDoNothing({ target: knowledgeChunks.id });
    }

    for (const r of state.aiRequests.values()) {
      await tx
        .insert(aiRequests)
        .values({
          id: r.id,
          organizationId: r.organization_id,
          userId: r.user_id,
          question: r.question,
          result: r.result,
          createdAt: toDate(r.created_at) ?? new Date(),
        })
        .onConflictDoNothing({ target: aiRequests.id });
    }
  });
}

export function persistToPostgres(state: YogaState): Promise<void> {
  if (!isPostgresConfigured()) return Promise.resolve();
  writeQueue = writeQueue
    .then(() => runPersist(state))
    .catch((err) => {
      console.error("Failed to persist YogaOS state to PostgreSQL:", err);
    });
  return writeQueue;
}

export async function ensureHydratedFromPostgres(state: YogaState): Promise<void> {
  if (hydrated || !isPostgresConfigured()) return;
  if (!hydratePromise) {
    hydratePromise = (async () => {
      try {
        const existingOrgs = await db.select().from(organizations).limit(1);
        if (existingOrgs.length === 0) {
          // First run on fresh Cloud SQL DB: persist initial seeded demo studio
          await runPersist(state);
          hydrated = true;
          return;
        }

        const [
          userRows,
          orgRows,
          memRows,
          settingRows,
          studentRows,
          hpRows,
          auditRows,
          classRows,
          assignRows,
          schRows,
          bookingRows,
          paymentRows,
          subscriptionPlanRows,
          crmLeadRows,
          paymentScheduleRows,
          srcRows,
          chunkRows,
          aiRows,
        ] = await Promise.all([
          db.select().from(users),
          db.select().from(organizations),
          db.select().from(memberships),
          db.select().from(studioSettings),
          db.select().from(students),
          db.select().from(healthProfiles),
          db.select().from(healthAudit),
          db.select().from(classPlans),
          db.select().from(classAssignments),
          db.select().from(schedules),
          db.select().from(bookings),
          db.select().from(payments),
          db.select().from(subscriptionPlans),
          db.select().from(crmLeads),
          db.select().from(paymentSchedules),
          db.select().from(knowledgeSources),
          db.select().from(knowledgeChunks),
          db.select().from(aiRequests),
        ]);

        state.users.clear();
        for (const u of userRows) {
          state.users.set(u.id, {
            id: u.id,
            uid: u.uid,
            email: u.email,
            password_hash: u.passwordHash,
            full_name: u.fullName,
            is_active: u.isActive,
          });
        }

        state.organizations.clear();
        for (const o of orgRows) {
          state.organizations.set(o.id, {
            id: o.id,
            name: o.name,
            slug: o.slug,
            created_at: toIso(o.createdAt),
          });
        }

        state.memberships.clear();
        for (const m of memRows) {
          state.memberships.set(m.id, {
            id: m.id,
            organization_id: m.organizationId,
            user_id: m.userId,
            role: m.role,
          });
        }

        state.settingsStore.clear();
        for (const s of settingRows) {
          state.settingsStore.set(s.organizationId, {
            version: s.version,
            config: s.config,
            usage: s.usage,
          });
        }

        state.students.clear();
        for (const s of studentRows) {
          state.students.set(s.id, {
            id: s.id,
            organization_id: s.organizationId,
            user_id: s.userId,
            full_name: s.fullName,
            email: s.email,
            phone: s.phone,
            notes: s.notes,
            is_active: s.isActive,
            anonymized_at: toIso(s.anonymizedAt),
            created_at: toIso(s.createdAt),
          });
        }

        state.healthProfiles.clear();
        for (const hp of hpRows) {
          state.healthProfiles.set(hp.studentId, {
            version: hp.version,
            consent_recorded_at: toIso(hp.consentRecordedAt),
            consent_version: hp.consentVersion,
            updated_at: toIso(hp.updatedAt),
            details: hp.details,
          });
        }

        state.healthAudit.length = 0;
        for (const a of auditRows) {
          state.healthAudit.push({
            id: a.id,
            student_id: a.studentId,
            actor_id: a.actorId,
            actor_name: a.actorName,
            action: a.action,
            created_at: toIso(a.createdAt),
          });
        }

        state.classes.clear();
        for (const c of classRows) {
          state.classes.set(c.id, {
            id: c.id,
            organization_id: c.organizationId,
            title: c.title,
            objective: c.objective,
            target_minutes: c.targetMinutes,
            is_template: c.isTemplate,
            version: c.version,
            blocks: c.blocks,
            updated_at: toIso(c.updatedAt),
          });
        }

        state.classAssignments.clear();
        for (const a of assignRows) {
          state.classAssignments.set(a.id, {
            id: a.id,
            organization_id: a.organizationId,
            student_id: a.studentId,
            class_id: a.classId,
            class_version: a.classVersion,
            title: a.title,
            plan: a.plan,
            exercises: a.exercises,
            created_at: toIso(a.createdAt),
          });
        }

        state.schedules.clear();
        for (const s of schRows) {
          state.schedules.set(s.id, {
            id: s.id,
            organization_id: s.organizationId,
            series_id: s.seriesId,
            class_id: s.classId,
            class_version: s.classVersion,
            instructor_id: s.instructorId,
            instructor_name: s.instructorName,
            room: s.room,
            room_key: s.roomKey,
            timezone: s.timezone,
            starts_at: toIso(s.startsAt),
            ends_at: toIso(s.endsAt),
            capacity: s.capacity,
            waitlist_enabled: s.waitlistEnabled,
            cancelled_at: toIso(s.cancelledAt),
            plan: s.plan,
            exercises: s.exercises,
          });
        }

        state.bookings.clear();
        for (const b of bookingRows) {
          state.bookings.set(b.id, {
            id: b.id,
            schedule_id: b.scheduleId,
            student_id: b.studentId,
            status: b.status,
            attendance: b.attendance,
            requested_at: toIso(b.requestedAt),
            confirmed_at: toIso(b.confirmedAt),
            adapted_plan: b.adaptedPlan,
          });
        }

        state.payments.clear();
        for (const p of paymentRows) {
          state.payments.set(p.bookingId, {
            amount_minor: p.amountMinor,
            status: p.status,
            updated_at: toIso(p.updatedAt),
          });
        }

        state.subscriptionPlans.clear();
        for (const sp of subscriptionPlanRows) {
          state.subscriptionPlans.set(sp.id, {
            id: sp.id,
            organization_id: sp.organizationId,
            instructor_id: sp.instructorId,
            room: sp.room,
            title: sp.title,
            description: sp.description,
            sessions_count: sp.sessionsCount,
            duration_days: sp.durationDays,
            price_minor: sp.priceMinor,
            is_active: sp.isActive,
            created_at: toIso(sp.createdAt),
            updated_at: toIso(sp.updatedAt),
          });
        }

        state.crmLeads.clear();
        for (const ld of crmLeadRows) {
          state.crmLeads.set(ld.id, {
            id: ld.id,
            organization_id: ld.organizationId,
            instructor_id: ld.instructorId,
            student_id: ld.studentId,
            subscription_plan_id: ld.subscriptionPlanId,
            full_name: ld.fullName,
            contact: ld.contact,
            stage: ld.stage,
            notes: ld.notes,
            next_contact_date: toIso(ld.nextContactDate),
            updated_at: toIso(ld.updatedAt),
          });
        }

        state.paymentSchedules.clear();
        for (const ps of paymentScheduleRows) {
          state.paymentSchedules.set(ps.id, {
            id: ps.id,
            organization_id: ps.organizationId,
            student_id: ps.studentId,
            schedule_id: ps.scheduleId,
            instructor_id: ps.instructorId,
            subscription_plan_id: ps.subscriptionPlanId,
            title: ps.title,
            base_amount_minor: ps.baseAmountMinor,
            discount_minor: ps.discountMinor,
            discount_label: ps.discountLabel,
            paid_amount_minor: ps.paidAmountMinor,
            due_date: toIso(ps.dueDate),
            installments: Array.isArray(ps.installments) ? ps.installments : [],
            notes: ps.notes,
            updated_at: toIso(ps.updatedAt),
          });
        }

        state.knowledgeSources.clear();
        for (const src of srcRows) {
          state.knowledgeSources.set(src.id, {
            id: src.id,
            organization_id: src.organizationId,
            title: src.title,
            source_type: src.sourceType,
            status: src.status,
            created_at: toIso(src.createdAt),
            indexed_at: toIso(src.indexedAt),
            processing_error: src.processingError,
            student_visible: src.studentVisible,
            context: src.context,
            raw_content: src.rawContent,
          });
        }

        state.knowledgeChunks.clear();
        for (const ch of chunkRows) {
          state.knowledgeChunks.set(ch.id, {
            id: ch.id,
            source_id: ch.sourceId,
            organization_id: ch.organizationId,
            chunk_index: ch.chunkIndex,
            content: ch.content,
          });
        }

        state.aiRequests.clear();
        for (const r of aiRows) {
          state.aiRequests.set(r.id, {
            id: r.id,
            organization_id: r.organizationId,
            user_id: r.userId,
            question: r.question,
            result: r.result,
            created_at: toIso(r.createdAt),
          });
        }

        hydrated = true;
      } catch (err) {
        console.error("Failed to hydrate YogaOS state from PostgreSQL:", err);
        hydratePromise = null;
      }
    })();
  }
  await hydratePromise;
}
