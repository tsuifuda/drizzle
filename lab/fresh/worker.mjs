import { createLabWorker } from "../worker.mjs";
import selected from "./stage.json";
import { protection } from "./protection.ts";
import { inquiries } from "./schema.ts";

export default createLabWorker("fresh", selected, {
  firstProtectedStage: "both-protected",
  protection,
  fullProtection: protection,
  schema: { inquiries },
});
