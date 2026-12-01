import { index, integer, jsonb, pgTable, text, timestamp } from "drizzle-orm/pg-core";
import type { Member } from "kharcha-mcp";
import { user } from "./auth-schema";

export const groups = pgTable(
  "groups",
  {
    id: text("id").primaryKey(),
    ownerId: text("owner_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    members: jsonb("members").$type<Member[]>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("groups_owner_idx").on(table.ownerId)],
);

export const expenses = pgTable(
  "expenses",
  {
    id: text("id").primaryKey(),
    groupId: text("group_id")
      .notNull()
      .references(() => groups.id, { onDelete: "cascade" }),
    description: text("description").notNull(),
    amountPaise: integer("amount_paise").notNull(),
    paidBy: text("paid_by").notNull(),
    splitType: text("split_type").notNull(),
    shares: jsonb("shares").$type<Record<string, number>>().notNull(),
    spentOn: text("spent_on").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("expenses_group_idx").on(table.groupId)],
);

export const settlements = pgTable(
  "settlements",
  {
    id: text("id").primaryKey(),
    groupId: text("group_id")
      .notNull()
      .references(() => groups.id, { onDelete: "cascade" }),
    fromMember: text("from_member").notNull(),
    toMember: text("to_member").notNull(),
    amountPaise: integer("amount_paise").notNull(),
    settledOn: text("settled_on").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("settlements_group_idx").on(table.groupId)],
);
