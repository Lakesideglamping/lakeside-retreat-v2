import nodemailer, { type Transporter } from "nodemailer";
import { logger } from "./logger";
import { prisma } from "./db";
import { getAll } from "./accommodations";
import {
  type BookingEmailData as TemplateBookingData,
  escapeHtml,
  formatAccommodationName,
  bookingConfirmationHtml,
  bookingConfirmationCottageHtml,
  preArrivalHtml,
  checkoutReviewReminderHtml,
  checkoutInstructionsCottageHtml,
  checkoutInstructionsDomeHtml,
  cancellationHtml,
  systemAlertHtml,
} from "./email-templates";

export type { BookingEmailData } from "./email-templates";
export { formatAccommodationName } from "./email-templates";

const isConfigured =
  !!process.env.EMAIL_USER && !!process.env.EMAIL_PASS;

function createTransporter() {
  if (!isConfigured) return null;
  return nodemailer.createTransport({
    host: process.env.EMAIL_HOST || "smtp.titan.email",
    port: Number(process.env.EMAIL_PORT) || 587,
    secure: false,
    auth: {
      user: process.env.EMAIL_USER!,
      pass: process.env.EMAIL_PASS!,
    },
  });
}

const contactTo = () =>
  process.env.CONTACT_EMAIL || process.env.EMAIL_USER || "";

// Wraps transporter.sendMail so every attempt — successful or not — lands in
// email_sends. Admin UI reads that table to show per-booking communications.
// A DB insert failure must never break the send path, so the logging write
// is best-effort.
async function sendAndLog(
  transporter: Transporter,
  mail: nodemailer.SendMailOptions,
  meta: { template: string; bookingId?: string | null }
): Promise<void> {
  const recipient = Array.isArray(mail.to)
    ? mail.to.map(String).join(", ")
    : String(mail.to ?? "");
  const subject = typeof mail.subject === "string" ? mail.subject : String(mail.subject ?? "");

  try {
    await transporter.sendMail(mail);
    await prisma.email_sends
      .create({
        data: {
          booking_id: meta.bookingId ?? null,
          template: meta.template,
          recipient,
          subject,
          status: "sent",
        },
      })
      .catch((logErr) =>
        logger.warn("[email] failed to persist send log", {
          template: meta.template,
          error: String(logErr),
        })
      );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await prisma.email_sends
      .create({
        data: {
          booking_id: meta.bookingId ?? null,
          template: meta.template,
          recipient,
          subject,
          status: "failed",
          error: message,
        },
      })
      .catch(() => {});
    throw err;
  }
}

interface ContactEmailData {
  name: string;
  email: string;
  subject: string;
  message: string;
}

const subjectLabels: Record<string, string> = {
  booking: "Booking Enquiry",
  availability: "Availability Check",
  special: "Special Request",
  feedback: "Feedback",
  other: "General Enquiry",
};

export async function sendContactEmail(data: ContactEmailData): Promise<void> {
  const transporter = createTransporter();
  if (!transporter) {
    logger.info("[email] Not configured — skipping send", { data });
    return;
  }

  const subjectLabel = subjectLabels[data.subject] || data.subject;
  const subjectLine = `Website Enquiry: ${subjectLabel} from ${data.name}`;

  const safeName = escapeHtml(data.name);
  const safeEmail = escapeHtml(data.email);
  const safeSubjectLabel = escapeHtml(subjectLabel);
  const safeMessage = escapeHtml(data.message);

  await sendAndLog(transporter, {
    from: `"Lakeside Retreat" <${process.env.EMAIL_USER}>`,
    to: contactTo(),
    replyTo: data.email,
    subject: subjectLine,
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 600px;">
        <h2 style="color: #2d5a5a;">New Contact Form Submission</h2>
        <table style="width: 100%; border-collapse: collapse;">
          <tr><td style="padding: 8px; font-weight: bold; color: #753742;">Name</td><td style="padding: 8px;">${safeName}</td></tr>
          <tr><td style="padding: 8px; font-weight: bold; color: #753742;">Email</td><td style="padding: 8px;"><a href="mailto:${safeEmail}">${safeEmail}</a></td></tr>
          <tr><td style="padding: 8px; font-weight: bold; color: #753742;">Subject</td><td style="padding: 8px;">${safeSubjectLabel}</td></tr>
        </table>
        <div style="margin-top: 16px; padding: 16px; background: #FAF4F5; border-radius: 8px;">
          <p style="margin: 0; white-space: pre-wrap;">${safeMessage}</p>
        </div>
        <p style="margin-top: 16px; color: #64748b; font-size: 12px;">
          Sent from the Lakeside Retreat website contact form.
        </p>
      </div>
    `,
  }, { template: "contact_enquiry" });
}

interface LegacyBookingEmailData {
  guestName: string;
  guestEmail: string;
  accommodation: string;
  checkIn: string;
  checkOut: string;
  guests: number;
  totalAmount: number;
  bookingId?: string;
  // Short guest-facing reference (BK-2026-00042). Shown in the email; bookingId
  // is still what the send is logged against.
  bookingReference?: string;
  depositStatus?: "held" | "failed_to_hold" | "pending";
}

/**
 * Resolve whatever the caller passed as `accommodation` to a canonical id.
 *
 * Callers are not consistent: the Stripe webhook sends the display name
 * ("Lakeside Cottage") because that reads better in the host notification's
 * subject line, while other paths send the slug ("lakeside-cottage"). Both
 * must route to the right template, so match against accommodations.ts —
 * the single source of truth — rather than sniffing for substrings.
 *
 * Returns undefined for anything unrecognised; callers decide the fallback.
 */
function resolveAccommodationId(value: string): string | undefined {
  const key = value.trim().toLowerCase();
  if (!key) return undefined;
  return getAll().find(
    (a) => a.id.toLowerCase() === key || a.name.toLowerCase() === key
  )?.id;
}

export async function sendBookingConfirmation(
  data: LegacyBookingEmailData
): Promise<void> {
  const transporter = createTransporter();
  if (!transporter) {
    logger.info("[email] Not configured — skipping booking confirmation", { data });
    return;
  }

  const safeGuestName = escapeHtml(data.guestName);
  const safeGuestEmail = escapeHtml(data.guestEmail);
  const safeAccommodation = escapeHtml(data.accommodation);
  const safeCheckIn = escapeHtml(data.checkIn);
  const safeCheckOut = escapeHtml(data.checkOut);
  const safeGuests = escapeHtml(data.guests);
  const safeTotal = escapeHtml(data.totalAmount.toFixed(2));
  const safeReference = escapeHtml(data.bookingReference ?? "");

  // The domes and the cottage get different confirmations: the copy names the
  // spa vs the hot tub, the non-smoking wording, and which side of the
  // driveway to park on. Sending one to the other's guest is plainly wrong,
  // so the property decides the template.
  const isCottage = resolveAccommodationId(data.accommodation) === "lakeside-cottage";
  const renderConfirmation = isCottage
    ? bookingConfirmationCottageHtml
    : bookingConfirmationHtml;

  // Templates escape their own inputs, so pass raw values here; the
  // pre-escaped safe* locals above are for the host notification only.
  await sendAndLog(transporter, {
    from: `"Lakeside Retreat" <${process.env.EMAIL_USER}>`,
    to: data.guestEmail,
    subject: `Booking Confirmation - Lakeside Retreat`,
    html: renderConfirmation({
      guest_name: data.guestName,
      guest_email: data.guestEmail,
      accommodation: data.accommodation,
      check_in: data.checkIn,
      check_out: data.checkOut,
      num_guests: data.guests,
      // toFixed(2) keeps the trailing cents the template would otherwise drop,
      // so $650 renders as $650.00 rather than $650.
      total_price: data.totalAmount.toFixed(2),
      booking_id: data.bookingId,
      booking_reference: data.bookingReference,
    }),
  }, { template: "booking_confirmation_guest", bookingId: data.bookingId });

  // Also notify the host
  await sendAndLog(transporter, {
    from: `"Lakeside Retreat" <${process.env.EMAIL_USER}>`,
    to: contactTo(),
    subject: `New Booking: ${data.accommodation} - ${data.checkIn} to ${data.checkOut}`,
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 600px;">
        <h2 style="color: #2d5a5a;">New Booking Received</h2>
        <table style="width: 100%; border-collapse: collapse;">
          ${safeReference ? `<tr><td style="padding: 8px; font-weight: bold;">Reference</td><td style="padding: 8px;">${safeReference}</td></tr>` : ""}
          <tr><td style="padding: 8px; font-weight: bold;">Guest</td><td style="padding: 8px;">${safeGuestName} (${safeGuestEmail})</td></tr>
          <tr><td style="padding: 8px; font-weight: bold;">Accommodation</td><td style="padding: 8px;">${safeAccommodation}</td></tr>
          <tr><td style="padding: 8px; font-weight: bold;">Dates</td><td style="padding: 8px;">${safeCheckIn} to ${safeCheckOut}</td></tr>
          <tr><td style="padding: 8px; font-weight: bold;">Guests</td><td style="padding: 8px;">${safeGuests}</td></tr>
          <tr><td style="padding: 8px; font-weight: bold;">Total</td><td style="padding: 8px;">$${safeTotal} NZD</td></tr>
        </table>
      </div>
    `,
  }, { template: "booking_confirmation_host", bookingId: data.bookingId });
}

/* ---------------------------------------------------------------------------
 * Template-based email senders
 * ------------------------------------------------------------------------- */

const fromAddress = () => `"Lakeside Retreat" <${process.env.EMAIL_USER}>`;

export async function sendPreArrivalInstructions(
  booking: TemplateBookingData
): Promise<void> {
  const transporter = createTransporter();
  if (!transporter) {
    logger.warn("Email not configured - pre-arrival instructions skipped");
    return;
  }

  const name = formatAccommodationName(booking.accommodation);
  await sendAndLog(transporter, {
    from: fromAddress(),
    to: booking.guest_email,
    subject: `Your Arrival Instructions - Lakeside Retreat (${name})`,
    html: preArrivalHtml(booking),
  }, { template: "pre_arrival", bookingId: booking.booking_id });
  logger.info(`Pre-arrival instructions sent to ${booking.guest_email}`);
}

/** The check-out list for the guest's property, at 6am on departure morning. */
export async function sendCheckoutInstructions(
  booking: TemplateBookingData
): Promise<void> {
  const transporter = createTransporter();
  if (!transporter) {
    logger.warn("Email not configured - check-out instructions skipped");
    return;
  }

  // The cottage and the domes have different lists (BBQ and hotplate vs the
  // Weber, cooktop and spa cover), so the property decides the template.
  const propertyId = resolveAccommodationId(booking.accommodation);
  const isCottage = propertyId === "lakeside-cottage";
  await sendAndLog(transporter, {
    from: fromAddress(),
    to: booking.guest_email,
    subject: `Before you head off today - ${formatAccommodationName(propertyId ?? booking.accommodation)}`,
    html: isCottage
      ? checkoutInstructionsCottageHtml(booking)
      : checkoutInstructionsDomeHtml(booking),
  }, { template: "checkout_instructions", bookingId: booking.booking_id });
  logger.info(`Check-out instructions sent to ${booking.guest_email}`);
}

export async function sendCheckoutReviewReminder(
  booking: TemplateBookingData
): Promise<void> {
  const transporter = createTransporter();
  if (!transporter) {
    logger.warn("Email not configured - review reminder skipped");
    return;
  }

  await sendAndLog(transporter, {
    from: fromAddress(),
    to: booking.guest_email,
    subject: `${booking.guest_name.split(" ")[0]}, how was your stay at ${formatAccommodationName(resolveAccommodationId(booking.accommodation) ?? booking.accommodation)}?`,
    html: checkoutReviewReminderHtml(booking),
  }, { template: "checkout_review_reminder", bookingId: booking.booking_id });
  logger.info(`Review reminder email sent to ${booking.guest_email}`);
}

/**
 * Has a given template already gone out for this booking?
 *
 * The cancellation email has two senders — the admin cancel route and the
 * Stripe charge.refunded webhook — and an admin refund fires both within a
 * second of each other. The booking's status alone cannot settle who sends,
 * because the webhook can land before the admin route has written
 * "cancelled". email_sends is the one record both can consult, so each checks
 * it before sending. A DB error here reads as "not sent": a duplicate email
 * is the lesser harm than a cancelled guest hearing nothing.
 */
export async function hasSentEmail(
  bookingId: string,
  template: string
): Promise<boolean> {
  try {
    const row = await prisma.email_sends.findFirst({
      where: { booking_id: bookingId, template, status: "sent" },
      select: { id: true },
    });
    return row !== null;
  } catch {
    return false;
  }
}

export async function sendCancellationConfirmation(
  booking: TemplateBookingData & { refundEligible: boolean }
): Promise<void> {
  const transporter = createTransporter();
  if (!transporter) {
    logger.warn("Email not configured - cancellation confirmation skipped");
    return;
  }

  await sendAndLog(transporter, {
    from: fromAddress(),
    to: booking.guest_email,
    subject: "Booking Cancelled — Lakeside Retreat",
    html: cancellationHtml(booking),
  }, { template: "cancellation", bookingId: booking.booking_id });
  logger.info(`Cancellation confirmation sent to ${booking.guest_email}`);
}

export async function sendSystemAlert(
  alertType: string,
  message: string,
  details?: string
): Promise<void> {
  const transporter = createTransporter();
  if (!transporter) {
    logger.warn("Email not configured - system alert skipped");
    return;
  }

  await sendAndLog(transporter, {
    from: fromAddress(),
    to: contactTo(),
    subject: `Lakeside Retreat System Alert - ${alertType.toUpperCase()}`,
    html: systemAlertHtml({ alertType, message, details }),
  }, { template: "system_alert", bookingId: null });
  logger.info(`System alert sent: ${alertType}`);
}

/**
 * Send one rendered template to the host address, to prove delivery.
 *
 * testEmailConfiguration below only opens an SMTP connection — useful, but it
 * says nothing about whether a message arrives or how it looks once a mail
 * client has had its way with the HTML. This actually sends.
 *
 * Always to contactTo(), never to an address supplied by the caller: an admin
 * endpoint that emails arbitrary recipients is an open relay wearing a badge.
 *
 * Logged under a "test_" prefix so a test send can never be mistaken for a
 * real one when reading email_sends, and bookingId is null because no booking
 * is involved.
 */
export async function sendTestEmail(
  templateId: string,
  subject: string,
  html: string
): Promise<{ success: boolean; message: string; recipient?: string }> {
  const transporter = createTransporter();
  if (!transporter) {
    return {
      success: false,
      message: "Email not configured (missing EMAIL_USER or EMAIL_PASS)",
    };
  }

  const recipient = contactTo();
  if (!recipient) {
    return {
      success: false,
      message: "No recipient configured (set CONTACT_EMAIL or EMAIL_USER)",
    };
  }

  try {
    await sendAndLog(transporter, {
      from: fromAddress(),
      to: recipient,
      subject: `[TEST] ${subject}`,
      html,
    }, { template: `test_${templateId}`, bookingId: null });
    logger.info("Test email sent", { templateId, recipient });
    return { success: true, message: `Test email sent to ${recipient}`, recipient };
  } catch (error) {
    const errMsg = error instanceof Error ? error.message : String(error);
    logger.error("Test email failed", { templateId, error: errMsg });
    return { success: false, message: `Send failed: ${errMsg}` };
  }
}

export async function testEmailConfiguration(): Promise<{
  success: boolean;
  message: string;
}> {
  const transporter = createTransporter();
  if (!transporter) {
    return { success: false, message: "Email not configured (missing EMAIL_USER or EMAIL_PASS)" };
  }

  try {
    await transporter.verify();
    logger.info("SMTP connection verified successfully");
    return { success: true, message: "SMTP connection verified successfully" };
  } catch (error) {
    const errMsg = error instanceof Error ? error.message : String(error);
    logger.error("SMTP connection verification failed", { error: errMsg });
    return { success: false, message: `SMTP verification failed: ${errMsg}` };
  }
}
