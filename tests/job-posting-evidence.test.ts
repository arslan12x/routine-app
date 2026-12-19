import { afterEach, describe, expect, it, vi } from "vitest";
import { confirmsApplicationRecipient, fetchAllActiveLiveJobs } from "@/server/services/live-job-fetchers";
import { sendDirectEmail } from "@/server/services/email-transport";
import nodemailer from "nodemailer";
import { withUserDb } from "@/lib/db";

vi.mock("@/lib/db", () => ({ systemDb: {}, withUserDb: vi.fn() }));

vi.mock("nodemailer", () => ({ default: { createTransport: vi.fn() } }));
vi.mock("@/lib/crypto", () => ({ decryptSecret: () => "test-password" }));

afterEach(() => vi.unstubAllGlobals());

describe("job feed checks", () => {
  it("withdraws missing roles only for responding employer boards and never fills an empty feed with samples", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) =>
      url.includes("razorpaysoftwareprivatelimited") ? Response.json({ jobs: [] }) : new Response(null, { status: 404 })));
    const checkedBoards: string[] = [];
    expect(await fetchAllActiveLiveJobs({ categories: ["STARTUP"], checkedBoards })).toEqual([]);
    expect(checkedBoards).toEqual(["gh-razorpaysoftwareprivatelimited-"]);
  });

  it("confirms the current posting, URL and recipient before dispatch", async () => {
    const url = "https://razorpay.com/jobs/42";
    const job = { id: 42, absolute_url: url, title: "Software engineer",
      content: "&lt;p&gt;Please send your resume to hiring@razorpay.com.&lt;/p&gt;" };
    const fetch = vi.fn(async () => Response.json({ jobs: [job] }));
    vi.stubGlobal("fetch", fetch);
    const id = "gh-razorpaysoftwareprivatelimited-42";
    expect(await confirmsApplicationRecipient("Razorpay", id, url, "hiring@razorpay.com")).toBe(true);
    expect(await confirmsApplicationRecipient("Razorpay", id, url, "careers@razorpay.com")).toBe(false);
    fetch.mockImplementation(async () => Response.json({ jobs: [] }));
    expect(await confirmsApplicationRecipient("Razorpay", id, url, "hiring@razorpay.com")).toBe(false);
  });

  it("does not report success when SMTP rejects the message", async () => {
    vi.mocked(withUserDb).mockResolvedValueOnce({ externalUsername: "user@employer.org",
      metadata: { smtpHost: "mail.employer.org", encryptedPassword: "fixture" } });
    vi.mocked(nodemailer.createTransport).mockReturnValue({
      sendMail: vi.fn().mockRejectedValue(new Error("recipient rejected")),
    } as unknown as ReturnType<typeof nodemailer.createTransport>);
    await expect(sendDirectEmail({ userId: "user", to: "hiring@employer.org",
      subject: "Application", body: "Please see my application." })).rejects.toMatchObject({ code: "SMTP_FAILED" });
  });

  it("rejects dispatch when the sender mailbox is disconnected", async () => {
    vi.mocked(withUserDb).mockResolvedValueOnce(null);
    await expect(sendDirectEmail({ userId: "user", to: "hiring@employer.org",
      subject: "Application", body: "Please see my application." })).rejects.toMatchObject({ code: "EMAIL_REQUIRED" });
  });
});
