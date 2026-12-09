import { describe, it, expect } from "vitest";
import { emailPreviews } from "../email-previews";
import { systemAlertHtml } from "../email-templates";

/**
 * Every email template must render without throwing.
 *
 * On 2026-10-27 a commit changed systemAlertHtml's timestamp to
 * { dateStyle, timeStyle, timeZoneName }. ECMA-402 forbids mixing the *Style
 * shorthands with any individual field, and timeZoneName is a field, so the
 * Intl constructor threw "TypeError: Invalid option : option" on every call.
 *
 * Nobody noticed for six weeks, because of where it sat: sendSystemAlert()
 * evaluates the HTML as an argument before sendAndLog runs, so the throw
 * escaped before an attempt was logged. email_sends held zero system_alert
 * rows. The alerts for cron and Stripe-webhook failures — the monitoring
 * layer — could not render, and therefore never sent. It surfaced only when
 * someone opened the admin preview page, which renders the same function.
 *
 * A template that throws is worse than one that looks wrong, and the cost of
 * checking is one render each. So every registered preview is rendered here,
 * and the production alert path is exercised directly as well.
 */
describe("email templates render", () => {
  it.each(emailPreviews.map((p) => [p.id, p]))("%s renders a full document", (_id, preview) => {
    const html = preview.html();
    expect(html).toContain("<!DOCTYPE html>");
    expect(html.length).toBeGreaterThan(500);
  });

  it("the production system-alert path renders with a real timestamp", () => {
    // The exact shape every cron and the Stripe webhook call it with.
    const html = systemAlertHtml({
      alertType: "CRON_FAILURE",
      message: "Cron job failed: pre-arrival",
      details: "Error: connect ETIMEDOUT",
    });
    expect(html).toContain("CRON_FAILURE");
    expect(html).toContain("Cron job failed: pre-arrival");
    // The timestamp line must carry a zone abbreviation — that is the whole
    // reason timeZoneName is requested, and the thing that used to throw.
    expect(html).toMatch(/<strong>Time:<\/strong> .*(NZDT|NZST)/);
  });

  it("the registry has no duplicate ids", () => {
    const ids = emailPreviews.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
