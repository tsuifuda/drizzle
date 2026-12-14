import { createLabWorker } from "../worker.mjs";
import selected from "./stage.json";
import { protection, fullProtection } from "./protection.ts";
import { inquiries, plaintextInquiries } from "./schema.ts";

export default createLabWorker("existing", selected, {
  firstProtectedStage: "add-email",
  protection,
  fullProtection,
  schema: { inquiries },
  plaintextSchema: { inquiries: plaintextInquiries },
});
