import { describe, it, expect, beforeAll } from "vitest";

/**
 * Which kind of reply a guest's question gets.
 *
 * The general replies (greeting, pricing, booking) fire on a single word and
 * used to be checked first, so "How much is the security deposit?" got the
 * nightly price list because of "how much", and "hi, what time is
 * check-out?" got only "Hello! Welcome". A specific FAQ that matches more
 * than one word now wins; a general reply still answers when nothing more
 * specific fits.
 */
let ask: (message: string) => Promise<{ intent?: string; response: string }>;

beforeAll(async () => {
  delete process.env.OPENAI_API_KEY; // keep the AI fallback out of the test
  const { processMessage } = await import("../chatbot");
  let n = 0;
  ask = (message) => processMessage(`routing-test-${n++}`, message);
});

describe("chatbot routing", () => {
  it("answers a specific question even when it opens with a greeting", async () => {
    const r = await ask("hi, what time is check-out?");
    expect(r.intent).toBe("faq");
    expect(r.response).toContain("10:00 AM");
  });

  it("gives the pet fee, not the price list, when asked how much it is", async () => {
    const r = await ask("How much is the pet fee?");
    expect(r.intent).toBe("faq");
    expect(r.response).toContain("$25");
  });

  it("tells guests what is included instead of how to book", async () => {
    const r = await ask("What's included in my stay?");
    expect(r.intent).toBe("faq");
    expect(r.response).toContain("Kitchenette");
  });

  it("describes a property that is named outright, not the wine list", async () => {
    // "pinot" is also a wineries keyword; a named dome must win over that.
    const r = await ask("Tell me about Dome Pinot");
    expect(r.intent).toBe("accommodation");
    expect(r.response).toContain("Dome Pinot");
    expect(r.response).not.toContain("Rippon");
  });

  it("says there is no bond, however the question is phrased", async () => {
    for (const q of ["How much is the security deposit?", "how much is the bond?", "What happens if we break something?"]) {
      const r = await ask(q);
      expect(r.response, q).toContain("don't take a security deposit or bond");
    }
  });

  it("still uses the general replies when nothing more specific fits", async () => {
    expect((await ask("hi")).intent).toBe("greeting");
    expect((await ask("What are your prices?")).intent).toBe("pricing");
    expect((await ask("Can I stay on March 3?")).intent).toBe("booking");
    expect((await ask("thanks!")).intent).toBe("thanks");
  });
});
