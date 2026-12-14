import { defineProtection } from "../../src/fields.mjs";

// The add-email stage keeps the old email column in sync during the backfill.
export const protection = defineProtection(
  { inquiries: { email: { type: "text", nullable: true } } },
  { mirrorLegacyPlaintext: ["inquiries"] },
);

// Later stages add name and use the fields selected for that stage.
export const fullProtection = defineProtection({
  inquiries: {
    ...protection.inquiries,
    name: { type: "text", nullable: false },
  },
});
