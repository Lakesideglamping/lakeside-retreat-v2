import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { checkoutInstructionsCottageHtml } from "../email-templates";
import { readFileSync } from "fs";
import { join } from "path";

/**
 * The cottage check-out list goes out at 6am on departure morning.
 *
 * 6am in Cromwell is 18:00 UTC in NZST and 17:00 UTC in NZDT, so the cron
 * calls the route at both and the route sends only when nzHour() is 6. At
 * those UTC hours the server is still on the previous day, so the finder
 * must take "today" from New Zealand. Cottage only: the list is the
 * cottage's (dishwasher, hotplate, BBQ, key on the coffee table). These
 * freeze the clock at the firing times, then check the email's wording.
 */

const findMany = vi.fn();

vi.mock("../db", () => ({
  prisma: {
    bookings: { findMany: (args: unknown) => findMany(args) },
    review_requests: { findMany: async () => [] },
  },
}));
vi.mock("../logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("../email", () => ({
  sendCheckoutReviewReminder: vi.fn(),
}));

beforeEach(() => {
  findMany.mockReset();
  findMany.mockResolvedValue([]);
});
afterEach(() => vi.useRealTimers());

async function windowAt(utcIso: string) {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(utcIso));
  const { findCheckoutInstructionBookings } = await import("../marketing-automation");
  await findCheckoutInstructionBookings();
  const where = findMany.mock.calls[0][0].where;
  return {
    where,
    start: where.check_out.gte.toISOString().slice(0, 10),
    end: where.check_out.lt.toISOString().slice(0, 10),
  };
}

describe("check-out instructions timing", () => {
  it("in summer (NZDT), the 17:00 UTC call targets today's departures in NZ", async () => {
    // 17:00 UTC on 19 Dec is 06:00 on 20 Dec in Cromwell. The server still
    // thinks it is the 19th; departures on the 20th are the ones to email.
    const { where, start, end } = await windowAt("2026-12-19T17:00:00Z");
    expect(start).toBe("2026-12-20");
    expect(end).toBe("2026-12-21");
    expect(where.accommodation).toBe("lakeside-cottage");
  });

  it("in winter (NZST), the 18:00 UTC call targets today's departures in NZ", async () => {
    // 18:00 UTC on 10 July is 06:00 on 11 July in Cromwell.
    const { start, end } = await windowAt("2027-07-10T18:00:00Z");
    expect(start).toBe("2027-07-11");
    expect(end).toBe("2027-07-12");
  });
});

describe("check-out instructions send at 6am New Zealand time, all year", () => {
  it("knows which of the two calls is 6am in each season", async () => {
    const { nzHour, CHECKOUT_INSTRUCTIONS_NZ_HOUR } = await import("../marketing-automation");
    expect(CHECKOUT_INSTRUCTIONS_NZ_HOUR).toBe(6);
    // Summer: 17:00 UTC is 6am (sends); 18:00 UTC is 7am (does nothing).
    expect(nzHour(new Date("2026-12-19T17:00:00Z"))).toBe(6);
    expect(nzHour(new Date("2026-12-19T18:00:00Z"))).toBe(7);
    // Winter: 17:00 UTC is 5am (does nothing); 18:00 UTC is 6am (sends).
    expect(nzHour(new Date("2027-07-10T17:00:00Z"))).toBe(5);
    expect(nzHour(new Date("2027-07-10T18:00:00Z"))).toBe(6);
  });

  it("the route sends only at that hour", () => {
    const route = readFileSync(
      join(__dirname, "..", "..", "app", "api", "cron", "checkout-instructions", "route.ts"),
      "utf8"
    );
    expect(route).toMatch(/if \(hour !== CHECKOUT_INSTRUCTIONS_NZ_HOUR\)/);
  });

  it("is called at 17:00 and 18:00 UTC by the hourly cron script", () => {
    const tick = readFileSync(join(__dirname, "..", "..", "..", "scripts", "cron-tick.sh"), "utf8");
    expect(tick).toMatch(/^\s*17\|18\) call \/api\/cron\/checkout-instructions ;;/m);
  });
});

describe("check-out instructions email", () => {
  const html = checkoutInstructionsCottageHtml({
    guest_name: "Simone Smith",
    guest_email: "simone@example.com",
    accommodation: "lakeside-cottage",
    check_in: "2027-02-10",
    check_out: "2027-02-12",
    num_guests: 2,
    booking_id: "b_test",
    booking_reference: "LR-TEST",
  });

  it("greets the guest by first name, and speaks to their last morning", () => {
    expect(html).toContain("<p>Hi Simone,</p>");
    expect(html).toContain("Before you leave this morning");
    expect(html).not.toMatch(/tomorrow/i);
  });

  it("carries every item on the hosts' list", () => {
    for (const phrase of [
      "under the bed",
      "key on the coffee table or benchtop",
      "towel rack",
      "bathroom fan and the heat pump",
      "dishwasher",
      "BBQ and the hotplate",
      "Check-out is by 10:00am",
      "late check-out fee",
    ]) {
      expect(html, phrase).toContain(phrase);
    }
  });

  it("does not ask for a review: the 4pm email on departure day does that", () => {
    expect(html).not.toMatch(/review/i);
  });
});
