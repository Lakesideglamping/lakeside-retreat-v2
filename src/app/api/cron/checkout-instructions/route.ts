import { NextResponse } from "next/server";
import { verifyCronSecret } from "@/lib/cron-auth";
import { logger } from "@/lib/logger";
import {
  findCheckoutInstructionBookings,
  nzHour,
  CHECKOUT_INSTRUCTIONS_NZ_HOUR,
} from "@/lib/marketing-automation";
import { sendCheckoutInstructions, sendSystemAlert } from "@/lib/email";
import { prisma } from "@/lib/db";

const TEMPLATE = "checkout_instructions";

/**
 * The check-out list for each guest's property (cottage or dome), sent at
 * 6am on departure morning.
 *
 * scripts/cron-tick.sh calls this at 17:00 and 18:00 UTC, because 6am in
 * Cromwell is 18:00 UTC in NZST and 17:00 UTC in NZDT. Whichever call lands
 * at 6am New Zealand time sends; the other returns without doing anything.
 * Direct bookings only; see findCheckoutInstructionBookings.
 */
export async function POST(request: Request) {
  if (!verifyCronSecret(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const hour = nzHour();
  if (hour !== CHECKOUT_INSTRUCTIONS_NZ_HOUR) {
    return NextResponse.json({ success: true, skipped: `not ${CHECKOUT_INSTRUCTIONS_NZ_HOUR}am in NZ (it is ${hour}:00)` });
  }

  try {
    const bookings = await findCheckoutInstructionBookings();

    // Skip anyone already sent this list. Guards against the cron running
    // twice or retrying after a partial failure.
    const alreadySent = await prisma.email_sends.findMany({
      where: {
        booking_id: { in: bookings.map((b) => b.id) },
        template: TEMPLATE,
        status: "sent",
      },
      select: { booking_id: true },
    });
    const sentIds = new Set(alreadySent.map((r) => r.booking_id));
    const pending = bookings.filter((b) => !sentIds.has(b.id));

    let sent = 0;
    const failures: string[] = [];

    // One booking per try/catch: sendAndLog rethrows, so without this one bad
    // address would end the loop and every guest behind it would get nothing.
    for (const booking of pending) {
      try {
        await sendCheckoutInstructions({
          guest_name: booking.guest_name ?? "Guest",
          guest_email: booking.guest_email,
          accommodation: booking.accommodation,
          check_in: booking.check_in.toISOString(),
          check_out: booking.check_out.toISOString(),
          num_guests: booking.guests,
          booking_id: booking.id,
          booking_reference: booking.reference,
        });
        sent++;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        logger.error("Check-out instructions failed for booking", {
          job: "checkout-instructions",
          bookingId: booking.id,
          error: message,
        });
        failures.push(`${booking.id}: ${message}`);
      }
    }

    logger.info("Check-out instructions processing completed", {
      job: "checkout-instructions",
      sent,
      failed: failures.length,
    });

    // The finder only looks at today's departures at 6am, so a guest missed
    // now is not offered again. Say so in the alert.
    if (failures.length > 0) {
      sendSystemAlert(
        "CRON_FAILURE",
        `Check-out instructions: ${failures.length} of ${pending.length} email(s) failed`,
        `${failures.join("\n")}\n\nThese guests will NOT be retried. Message them directly if they still need the check-out list.`
      ).catch(() => {});
    }

    return NextResponse.json({ success: true, sent, failed: failures.length });
  } catch (error) {
    logger.error("Check-out instructions processing failed", {
      job: "checkout-instructions",
      error: String(error),
    });
    sendSystemAlert("CRON_FAILURE", "Cron job failed: checkout-instructions", String(error)).catch(() => {});
    return NextResponse.json({ error: "Internal error" }, { status: 500 });
  }
}
