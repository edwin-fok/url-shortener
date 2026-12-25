import { integer, text, timestamp, pgTable } from "drizzle-orm/pg-core";

export const links = pgTable('links', {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    url: text().notNull(),
    code: text().unique().notNull(),
    clicks: integer().notNull().default(0),
    createdAt: timestamp().notNull().defaultNow(),
    expiresAt: timestamp()
});

