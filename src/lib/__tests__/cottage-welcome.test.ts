import { describe, it, expect } from "vitest";
import {
  bookingConfirmationCottageHtml,
  bookingConfirmationHtml,
  preArrivalHtml,
} from "../email-templates";

/**
 * Direct cottage guests get the same welcome the hosts send channel guests
 * through Uplisting: the wood-fired hot tub is free from 3pm to 9pm and must
 * be booked 24 hours ahead, parking is in the double garage, and Instagram is
 * a way to reach Sandy. The pre-arrival email once told cottage guests they
 * were staying in a dome; it must name the cottage.
 */
const sample = {
  guest_name: "Simone",
  guest_email: "simone@example.com",
  check_in: "2027-02-10",
  check_out: "2027-02-12",
  num_guests: 2,
  total_price: "740.00",
  booking_id: "b_test",
  booking_reference: "LR-TEST",
};

describe("cottage booking confirmation", () => {
  const html = bookingConfirmationCottageHtml({ ...sample, accommodation: "lakeside-cottage" });

  it("gives the hot tub hours and asks for 24 hours' notice", () => {
    expect(html).toContain("wood-fired hot tub");
    expect(html).toContain("3:00pm");
    expect(html).toContain("9:00pm");
    expect(html).toContain("24 hours");
  });

  it("points guests to the double garage and Instagram", () => {
    expect(html).toContain("double garage");
    expect(html).toContain("@lakesideretreatnz");
  });

  it("keeps the cottage's own directions", () => {
    expect(html).toContain("The cottage is on your left-hand side");
  });
});

describe("dome booking confirmation", () => {
  const html = bookingConfirmationHtml({ ...sample, accommodation: "dome-pinot" });

  it("carries none of the cottage-only details", () => {
    expect(html).not.toContain("hot tub");
    expect(html).not.toContain("double garage");
  });
});

describe("guest greeting", () => {
  it("greets by first name in every guest email, the way the hosts write", async () => {
    const { checkoutReviewReminderHtml, cancellationHtml, greetingName } = await import("../email-templates");
    const full = { ...sample, guest_name: "Simone Smith" };
    const emails = [
      bookingConfirmationHtml({ ...full, accommodation: "dome-pinot" }),
      bookingConfirmationCottageHtml({ ...full, accommodation: "lakeside-cottage" }),
      preArrivalHtml({ ...full, accommodation: "lakeside-cottage" }),
      checkoutReviewReminderHtml({ ...full, accommodation: "dome-rose" }),
      cancellationHtml({ ...full, accommodation: "dome-rose", refundEligible: true }),
    ];
    for (const html of emails) {
      expect(html).toMatch(/<p>(Dear|Hi) Simone,<\/p>/);
      expect(html).not.toContain("Simone Smith,");
    }
    expect(greetingName("  Simone   Smith ")).toBe("Simone");
    expect(greetingName("")).toBe("there");
  });
});

describe("pre-arrival email", () => {
  it("names the cottage, never a dome, for cottage guests", () => {
    const html = preArrivalHtml({ ...sample, accommodation: "lakeside-cottage" });
    expect(html).toContain("Lakeside Cottage");
    expect(html).not.toMatch(/dome/i);
    expect(html).toContain("Wood-fired hot tub");
    expect(html).toContain("24 hours");
  });

  it("still welcomes dome guests to their dome, with no hot tub", () => {
    const html = preArrivalHtml({ ...sample, accommodation: "dome-rose" });
    expect(html).toContain("tranquil dome");
    expect(html).not.toContain("hot tub");
  });
});
