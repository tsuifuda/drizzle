import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { protectedColumns } from "../../src/index.mjs";

export const plaintextInquiries = sqliteTable("inquiries", {
  id: integer().primaryKey(),
  subject: text().notNull(),
  email: text(),
  name: text().notNull(),
});

export const inquiries = sqliteTable("inquiries", {
  id: integer().primaryKey(),
  subject: text().notNull(),
  email: text(),
  name: text().notNull(),
  ...protectedColumns(),
  tsuifudaUnprotectReceipt: text("tsuifuda_unprotect_receipt"),
});
