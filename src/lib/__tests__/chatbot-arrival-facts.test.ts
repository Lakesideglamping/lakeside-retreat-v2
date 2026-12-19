import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import { join } from "path";

/**
 * The chatbot told guests check-out was 11am and that self check-in used
 * digital codes. The terms, the booking confirmations and the pre-arrival
 * email all say 10am, with the key waiting on the benchtop. A guest who asked
 * the chatbot would have packed an hour late. These must agree.
 */
const ROOT = join(__dirname, "..", "..", "..");
const kbText = readFileSync(join(ROOT, "public", "chatbot-knowledge-base.json"), "utf8");
const kb = JSON.parse(kbText) as {
  policies: {
    checkIn: { time: string; selfCheckIn: string };
    checkOut: { time: string };
  };
};
const terms = readFileSync(join(ROOT, "src", "app", "(public)", "terms", "page.tsx"), "utf8");
const templates = readFileSync(join(ROOT, "src", "lib", "email-templates.ts"), "utf8");

describe("chatbot arrival facts", () => {
  it("gives the same check-in and check-out times as the terms", () => {
    expect(terms).toContain(`<strong>Check-in:</strong> ${kb.policies.checkIn.time}`);
    expect(terms).toContain(`<strong>Check-out:</strong> ${kb.policies.checkOut.time}`);
  });

  it("describes the benchtop key, the way the pre-arrival email does", () => {
    expect(templates).toContain("key will be waiting on the benchtop");
    expect(kb.policies.checkIn.selfCheckIn).toContain("benchtop");
  });

  it("never mentions an 11am check-out or digital codes anywhere", () => {
    expect(kbText).not.toMatch(/11:00 ?AM|11 ?am\b/i);
    expect(kbText).not.toMatch(/digital code/i);
  });

  it("never suggests kayaks are provided", () => {
    // There are no kayaks at Lakeside Retreat. "kayak" may appear as a search
    // keyword, and an answer may say we don't provide them, but no answer may
    // offer kayaking.
    const answers = (JSON.parse(kbText) as { faqs: { answer: string }[] }).faqs.map((f) => f.answer);
    for (const answer of answers) {
      if (/kayak/i.test(answer)) expect(answer).toMatch(/don't provide kayaks/);
    }
  });
});

describe("chatbot pet fee", () => {
  it("quotes the fee checkout actually charges, and no other", async () => {
    // The chatbot said $50 while checkout charged $25.
    const { getById } = await import("../accommodations");
    const fee = getById("lakeside-cottage")!.petFee!;
    expect(kbText).toContain(`$${fee} flat fee per stay`);
    const quoted = [...kbText.matchAll(/\$(\d+) flat fee per stay/g)].map((m) => Number(m[1]));
    expect(quoted.every((q) => q === fee)).toBe(true);
    // The structured field too, not just the prose: it said 50 after the
    // text had been corrected.
    const cottage = (JSON.parse(kbText) as { accommodations: { id: string; petFee?: number }[] })
      .accommodations.find((a) => a.id === "lakeside-cottage");
    expect(cottage?.petFee).toBe(fee);
  });
});

describe("chatbot security deposit", () => {
  it("matches the $300 hold the bookings table records", () => {
    const schema = readFileSync(join(ROOT, "prisma", "schema.prisma"), "utf8");
    const dbDefault = Number(/security_deposit_amount\s+Decimal\?\s+@default\(([\d.]+)\)/.exec(schema)![1]);
    const kbDeposit = (JSON.parse(kbText) as { policies: { securityDeposit: { amount: number } } })
      .policies.securityDeposit.amount;
    expect(kbDeposit).toBe(dbDefault);
    expect(kbText).toContain(`$${dbDefault} NZD security deposit`);
  });
});

describe("chatbot phrase matching", () => {
  it("matches whole words only, so 'hi' is not found inside 'which' or 'this'", async () => {
    const { containsPhrase } = await import("../chatbot");
    expect(containsPhrase("hi there", "hi")).toBe(true);
    expect(containsPhrase("which wineries are near you?", "hi")).toBe(false);
    expect(containsPhrase("is this dome pet friendly?", "hi")).toBe(false);
  });

  it("still matches plurals and hyphenated phrases", async () => {
    const { containsPhrase } = await import("../chatbot");
    expect(containsPhrase("what are your prices?", "price")).toBe(true);
    expect(containsPhrase("are the domes heated?", "dome")).toBe(true);
    expect(containsPhrase("what time is check-in?", "check-in")).toBe(true);
    expect(containsPhrase("how do i check in when i arrive?", "check in")).toBe(true);
  });
});
