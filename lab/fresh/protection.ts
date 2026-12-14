import { defineProtection } from "../../src/fields.mjs";

export const protection = defineProtection({
  inquiries: {
    email: { type: "text", nullable: true },
    name: { type: "text", nullable: false },
  },
});
