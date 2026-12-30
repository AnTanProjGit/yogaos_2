import crypto from "node:crypto";
import { eq } from "drizzle-orm";
import { db } from "./index.ts";
import { users } from "./schema.ts";

export async function getOrCreateFirebaseUser(uid: string, email: string, fullName: string) {
  try {
    const existingByEmail = await db
      .select()
      .from(users)
      .where(eq(users.email, email.toLowerCase()))
      .limit(1);

    if (existingByEmail[0] && existingByEmail[0].uid !== uid) {
      const updated = await db
        .update(users)
        .set({ uid, fullName: existingByEmail[0].fullName || fullName })
        .where(eq(users.id, existingByEmail[0].id))
        .returning();
      return updated[0];
    }

    const result = await db
      .insert(users)
      .values({
        id: crypto.randomUUID(),
        uid,
        email: email.toLowerCase(),
        fullName: fullName || email.split("@")[0],
        isActive: true,
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: { email: email.toLowerCase(), fullName: fullName || email.split("@")[0] },
      })
      .returning();
    return result[0];
  } catch (error) {
    console.error("Database user upsert failed:", error);
    throw new Error("Database query failed. Please try again later.", { cause: error });
  }
}
