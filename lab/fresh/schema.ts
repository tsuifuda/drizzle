import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { protectedColumns } from "../../src/index.mjs";

export const inquiries = sqliteTable("inquiries", {
  id: integer().primaryKey(),
  subject: text().notNull(),
  ...protectedColumns({ nullable: false }),
  tsuifudaUnprotectReceipt: text("tsuifuda_unprotect_receipt"),
});
