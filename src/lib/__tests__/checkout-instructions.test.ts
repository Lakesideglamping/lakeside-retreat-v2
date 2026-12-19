import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { checkoutInstructionsCottageHtml } from "../email-templates";
import { readFileSync } from "fs";
import { join } from "path";

/**
 * The cottage check-out list goes out on the guest's last evening.
 *
 * The cron fires at 06:00 UTC, which is 18:00 NZST / 19:00 NZDT, and the
 * finder targets bookings checking out TOMORROW in New Zealand. Cottage only:
 * the list is the cottage's (dishwasher, hotplate, BBQ, key on the coffee
 * table). These freeze the clock at the firing time and check the Prisma
 * query, then check the email says what the hosts' own list says.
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
  it("in summer (NZDT), targets tomorrow's cottage departures", async () => {
    // 06:00 UTC on 19 Dec is 19:00 on 19 Dec in Cromwell; tomorrow is the 20th.
    const { where, start, end } = await windowAt("2026-12-19T06:00:00Z");
    expect(start).toBe("2026-12-20");
    expect(end).toBe("2026-12-21");
    expect(where.accommodation).toBe("lakeside-cottage");
  });

  it("in winter (NZST), targets tomorrow's cottage departures", async () => {
    // 06:00 UTC on 10 July is 18:00 on 10 July in Cromwell; tomorrow is the 11th.
    const { start, end } = await windowAt("2027-07-10T06:00:00Z");
    expect(start).toBe("2027-07-11");
    expect(end).toBe("2027-07-12");
  });
});

describe("check-out instructions schedule", () => {
  it("is called at 06:00 UTC by the hourly cron script", () => {
    const tick = readFileSync(join(__dirname, "..", "..", "..", "scripts", "cron-tick.sh"), "utf8");
    expect(tick).toMatch(/^\s*06\) call \/api\/cron\/checkout-instructions ;;/m);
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

  it("greets the guest by first name", () => {
    expect(html).toContain("<p>Hi Simone,</p>");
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
