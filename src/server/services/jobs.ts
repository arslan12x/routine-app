import type { Prisma } from "@/generated/prisma/client";
import { withUserDb, systemDb } from "@/lib/db";
import { ApiError } from "@/lib/api";
import type { AppUser } from "@/lib/auth/session";
import { todayIn } from "@/lib/domain/dates";
import { syncFeatureTaskCompletion } from "@/server/services/tasks";
import {
  calculateNextStageTransition,
  FOLLOWUP_DAY_OFFSETS,
  shouldPromoteFollowUp,
  type ApplicationStage,
  type CompanyCategory,
  type CandidateExperienceLevel,
  CANDIDATE_EXPERIENCE_LEVELS,
  inferExperienceLevelFromTitle,
  matchesLocationFilter,
  type LocationEligibilityFilter,
} from "@/lib/domain/jobs";
import { generateJobEmailDraft, type EmailDraft } from "@/server/ai/jobs";
import { sendDirectEmail } from "@/server/services/email-transport";
import { confirmsApplicationRecipient, fetchAllActiveLiveJobs } from "@/server/services/live-job-fetchers";
import { classifyJobLocation, scoreLiveJobPriority, type NormalizedLiveJob } from "@/lib/domain/live-jobs";
import { COMPANY_CATEGORIES } from "@/lib/domain/jobs";
import { calculateAtsMatch, extractTaxonomySkills } from "@/lib/domain/ats-matcher";

export function extractSkillsFromText(text: string): string[] {
  if (!text) return [];
  return extractTaxonomySkills(text);
}

export async function saveUserResume(
  userId: string,
  input: {
    fileUrl?: string;
    rawText: string;
    skills?: string[];
    fileData?: string;
    mimeType?: string;
  }
) {
  const parsedText = input.rawText.trim();
  if (!parsedText) {
    throw new ApiError(400, "VALIDATION", "Resume text or document content is required");
  }

  const skills = input.skills && input.skills.length > 0 ? input.skills : extractSkillsFromText(parsedText);
  const fileUrl = input.fileUrl?.trim() || "/uploads/resumes/default-resume.pdf";

  return withUserDb(userId, (tx) =>
    tx.userResume.upsert({
      where: { userId },
      create: {
        userId,
        fileUrl,
        parsedText,
        fileData: input.fileData,
        mimeType: input.mimeType,
        skillsJson: skills,
      },
      update: {
        fileUrl,
        parsedText,
        fileData: input.fileData !== undefined ? input.fileData : undefined,
        mimeType: input.mimeType !== undefined ? input.mimeType : undefined,
        skillsJson: skills,
      },
    })
  );
}

export async function getUserResume(userId: string) {
  return withUserDb(userId, (tx) => tx.userResume.findUnique({ where: { userId } }));
}

export interface CandidateProfile {
  email: string;
  isCustom: boolean;
  experienceLevel: CandidateExperienceLevel;
  experienceYears: number;
}

export async function getCandidateProfile(userId: string): Promise<CandidateProfile> {
  const integration = await withUserDb(userId, (tx) =>
    tx.userIntegration.findUnique({
      where: {
        userId_provider: {
          userId,
          provider: "CANDIDATE_JOB_PROFILE",
        },
      },
    })
  );

  const rawMeta = integration?.metadata as Record<string, unknown> | null;
  const experienceLevel: CandidateExperienceLevel =
    typeof rawMeta?.experienceLevel === "string" &&
    CANDIDATE_EXPERIENCE_LEVELS.includes(rawMeta.experienceLevel as CandidateExperienceLevel)
      ? (rawMeta.experienceLevel as CandidateExperienceLevel)
      : "FRESHER";

  const experienceYears: number =
    typeof rawMeta?.experienceYears === "number"
      ? rawMeta.experienceYears
      : experienceLevel === "FRESHER"
      ? 0
      : experienceLevel === "JUNIOR"
      ? 2
      : experienceLevel === "MID"
      ? 4
      : 6;

  if (integration?.externalUsername?.trim()) {
    return {
      email: integration.externalUsername.trim(),
      isCustom: true,
      experienceLevel,
      experienceYears,
    };
  }

  const user = await systemDb.user.findUnique({
    where: { id: userId },
    select: { email: true },
  });

  return {
    email: user?.email || "",
    isCustom: false,
    experienceLevel,
    experienceYears,
  };
}

export async function saveCandidateProfile(
  userId: string,
  input: {
    email?: string;
    experienceLevel?: CandidateExperienceLevel;
    experienceYears?: number;
  }
): Promise<CandidateProfile> {
  const current = await getCandidateProfile(userId);
  let email = current.email;

  if (input.email !== undefined) {
    const trimmed = input.email.trim().toLowerCase();
    if (!trimmed || !trimmed.includes("@") || !trimmed.includes(".")) {
      throw new ApiError(400, "INVALID_EMAIL", "Please provide a valid email address for job applications");
    }
    email = trimmed;
  }

  const experienceLevel = input.experienceLevel || current.experienceLevel;
  const experienceYears =
    input.experienceYears !== undefined
      ? input.experienceYears
      : experienceLevel === "FRESHER"
      ? 0
      : experienceLevel === "JUNIOR"
      ? 2
      : experienceLevel === "MID"
      ? 4
      : 6;

  await withUserDb(userId, (tx) =>
    tx.userIntegration.upsert({
      where: {
        userId_provider: {
          userId,
          provider: "CANDIDATE_JOB_PROFILE",
        },
      },
      create: {
        userId,
        provider: "CANDIDATE_JOB_PROFILE",
        externalUsername: email,
        lastStatus: "VERIFIED",
        metadata: {
          experienceLevel,
          experienceYears,
          updatedAt: new Date().toISOString(),
        },
      },
      update: {
        externalUsername: email,
        lastStatus: "VERIFIED",
        metadata: {
          experienceLevel,
          experienceYears,
          updatedAt: new Date().toISOString(),
        },
      },
    })
  );

  return {
    email,
    isCustom: true,
    experienceLevel,
    experienceYears,
  };
}

export async function saveCandidateEmail(userId: string, email: string): Promise<string> {
  const profile = await saveCandidateProfile(userId, { email });
  return profile.email;
}

const recentlyChecked = () => ({ gte: new Date(Date.now() - 24 * 60 * 60 * 1000) });

export async function syncLiveJobsForCandidate(
  userId: string,
  liveJobs: NormalizedLiveJob[],
  options?: {
    categories?: CompanyCategory[];
    limit?: number;
    checkedBoards?: string[];
    experienceLevel?: CandidateExperienceLevel;
    locationFilter?: LocationEligibilityFilter;
  }
) {
  const limit = options?.limit ?? 30;
  const categories = options?.categories;
  const locationFilter = options?.locationFilter ?? "ALL_INDIA_ELIGIBLE";

  const candidateProfile = await getCandidateProfile(userId);
  const checkedAt = new Date();
  return withUserDb(userId, async (tx) => {
    // 1. Ensure all companies referenced in live jobs exist in database
    const companyNames = Array.from(new Set(liveJobs.map((j) => j.companyName)));
    const existingCompanies = await tx.company.findMany({
      where: { name: { in: companyNames } },
    });
    const companyMap = new Map(existingCompanies.map((c) => [c.name.toLowerCase(), c]));

    for (const job of liveJobs) {
      const key = job.companyName.toLowerCase();
      if (!companyMap.has(key)) {
        const created = await tx.company.create({
          data: {
            name: job.companyName,
            category: job.companyCategory,
            hrEmail: "",
            websiteUrl: job.jobUrl,
            location: job.jobLocation,
            hiresFromIndia: true,
            isIndiaBased: job.isIndiaBased,
            offersRemoteIndia: job.offersRemoteIndia,
            offersRelocation: job.offersRelocation,
            atsProvider: job.atsProvider,
          },
        });
        companyMap.set(key, created);
      }
    }

    const seen = new Set(liveJobs.map(job => job.externalJobId));
    const pending = await tx.jobApplication.findMany({
      where: { userId, stage: "TO_APPLY", appliedAt: null },
      select: { id: true, externalJobId: true },
    });
    const withdrawn = pending.filter(app => app.externalJobId && !seen.has(app.externalJobId)
      && options?.checkedBoards?.some(prefix => app.externalJobId!.startsWith(prefix)));
    if (withdrawn.length) {
      await tx.jobApplication.updateMany({
        where: { userId, id: { in: withdrawn.map(app => app.id) }, stage: "TO_APPLY", appliedAt: null },
        data: { listingCheckedAt: null, isLiveVerified: false, hrEmail: "" },
      });
    }

    // 3. User's resume & profile for ATS shortlist scoring
    const resume = await tx.userResume.findUnique({ where: { userId } });
    const resumeSkills = (resume?.skillsJson as string[]) || [];

    // 4. User's existing applications (prevent re-queuing already applied/active roles)
    const userExistingApps = await tx.jobApplication.findMany({
      where: { userId },
      select: { id: true, companyId: true, jobTitle: true, jobDescription: true, atsMatchScore: true, stage: true, appliedAt: true },
    });
    const existingByKey = new Map(userExistingApps.map(a => [`${a.companyId}|${a.jobTitle}`, a]));
    // 5. Filter live jobs by category, locationFilter, and limit
    const newApplicationsData: Array<{
      userId: string;
      companyId: string;
      jobTitle: string;
      jobUrl: string | null;
      jobLocation: string | null;
      jobDescription: string | null;
      atsMatchScore: number | null;
      atsBreakdownJson: string | null;
      externalJobId: string | null;
      postedAt: Date | null;
      isLiveVerified: boolean;
      listingCheckedAt: Date;
      hrEmail: string;
      stage: string;
    }> = [];

    const refreshedKeys = new Set<string>();
    for (const liveJob of liveJobs) {
      // Category check
      if (categories && categories.length > 0 && !categories.includes(liveJob.companyCategory as CompanyCategory)) {
        continue;
      }

      // Location filter check
      if (!matchesLocationFilter(liveJob, locationFilter)) {
        continue;
      }

      const comp = companyMap.get(liveJob.companyName.toLowerCase());
      if (!comp) continue;

      const appKey = `${comp.id}|${liveJob.title}`;
      if (refreshedKeys.has(appKey)) continue;
      refreshedKeys.add(appKey);
      const existing = existingByKey.get(appKey);
      if (existing && (existing.stage !== "TO_APPLY" || existing.appliedAt)) continue;
      if (!existing && newApplicationsData.length >= limit) continue;
      const match = resume ? calculateAtsMatch(resume.parsedText, resumeSkills, liveJob.title,
        liveJob.jobDescription, candidateProfile.experienceLevel) : null;
      const atsScore = match?.score ?? null;
      const atsBreakdown = match ? JSON.stringify(match) : null;
      if (existing) {
        await tx.jobApplication.updateMany({
          where: { id: existing.id, userId, stage: "TO_APPLY", appliedAt: null },
          data: { listingCheckedAt: checkedAt, isLiveVerified: true, hrEmail: liveJob.hrEmail,
            externalJobId: liveJob.externalJobId, jobUrl: liveJob.jobUrl, jobLocation: liveJob.jobLocation,
            jobDescription: liveJob.jobDescription, postedAt: liveJob.postedAt,
            atsMatchScore: atsScore, atsBreakdownJson: atsBreakdown },
        });
      } else {
        newApplicationsData.push({
          userId,
          companyId: comp.id,
          jobTitle: liveJob.title,
          jobUrl: liveJob.jobUrl,
          jobLocation: liveJob.jobLocation,
          jobDescription: liveJob.jobDescription || null,
          atsMatchScore: atsScore,
          atsBreakdownJson: atsBreakdown,
          externalJobId: liveJob.externalJobId,
          postedAt: liveJob.postedAt ? new Date(liveJob.postedAt) : null,
          isLiveVerified: true,
          listingCheckedAt: checkedAt,
          hrEmail: liveJob.hrEmail,
          stage: "TO_APPLY",
        });
      }
    }

    if (newApplicationsData.length > 0) {
      await tx.jobApplication.createMany({
        data: newApplicationsData,
        skipDuplicates: true,
      });
    }

    return tx.jobApplication.findMany({
      where: { userId, stage: "TO_APPLY", listingCheckedAt: recentlyChecked() },
      include: { company: true },
      orderBy: [{ postedAt: "desc" }, { createdAt: "desc" }],
    });
  });
}

/**
 * Re-scores all active TO_APPLY job applications against candidate's current resume.
 */
export async function recalculateUserAtsScores(userId: string): Promise<number> {
  const candidateProfile = await getCandidateProfile(userId);
  return withUserDb(userId, async (tx) => {
    const resume = await tx.userResume.findUnique({ where: { userId } });
    if (!resume) return 0;

    const resumeSkills = (resume.skillsJson as string[]) || [];

    const toApplyApps = await tx.jobApplication.findMany({
      where: { userId, stage: "TO_APPLY", listingCheckedAt: recentlyChecked() },
    });

    for (const app of toApplyApps) {
      const match = calculateAtsMatch(
        resume.parsedText,
        resumeSkills,
        app.jobTitle,
        app.jobDescription,
        candidateProfile.experienceLevel
      );
      await tx.jobApplication.update({
        where: { id: app.id },
        data: {
          atsMatchScore: match.score,
          atsBreakdownJson: JSON.stringify(match),
        },
      });
    }

    return toApplyApps.length;
  });
}

export async function queueApplications(
  userId: string,
  categories: CompanyCategory[] = [...COMPANY_CATEGORIES],
  limit = 30,
  experienceLevel?: CandidateExperienceLevel,
  locationFilter: LocationEligibilityFilter = "ALL_INDIA_ELIGIBLE"
) {
  const candidate = await getCandidateProfile(userId);
  const expLevel = experienceLevel || candidate.experienceLevel || "FRESHER";

  // Fetch real-time active jobs
  const checkedBoards: string[] = [];
  const liveJobs = await fetchAllActiveLiveJobs({
    checkedBoards,
    categories,
    experienceLevel: expLevel,
  });

  return syncLiveJobsForCandidate(userId, liveJobs, {
    checkedBoards,
    categories,
    limit,
    experienceLevel: expLevel,
    locationFilter,
  });
}

export async function backfillApplications(
  userId: string,
  categories?: CompanyCategory[],
  locationFilter?: LocationEligibilityFilter
) {
  const currentToApply = await withUserDb(userId, (tx) =>
    tx.jobApplication.count({
      where: { userId, stage: "TO_APPLY", listingCheckedAt: recentlyChecked() },
    })
  );

  const needed = Math.max(0, 30 - currentToApply);
  if (needed > 0) {
    const cats = categories && categories.length > 0 ? categories : [...COMPANY_CATEGORIES];
    await queueApplications(userId, cats, needed, undefined, locationFilter);
  }
}

/** Refreshes the 2-day batch across ALL 7 categories and shifts previous applied jobs to Follow-Up 1 */
export async function refreshAndRotateHiringBatch(
  userId: string,
  categories: CompanyCategory[] = [...COMPANY_CATEGORIES],
  experienceLevel?: CandidateExperienceLevel,
  locationFilter?: LocationEligibilityFilter
) {
  // 2. Advance previously applied TO_APPLY companies to FOLLOW_UP_1 (Day 4 window)
  const now = new Date();
  const nextActionAt = new Date(now.getTime() + 4 * 24 * 60 * 60 * 1000);

  await withUserDb(userId, async (tx) => {
    await tx.jobApplication.updateMany({
      where: {
        userId,
        stage: "TO_APPLY",
        appliedAt: { not: null },
      },
      data: {
        stage: "FOLLOW_UP_1",
        nextActionAt,
      },
    });
  });

  // 3. Queue at least 30 fresh currently hiring opportunities into TO_APPLY tailored to candidate experience and location filter
  return queueApplications(userId, categories, 30, experienceLevel, locationFilter);
}

export async function listUserApplications(
  userId: string,
  filters?: {
    stage?: string;
    categories?: CompanyCategory[];
    experienceLevel?: CandidateExperienceLevel;
    locationFilter?: LocationEligibilityFilter;
  }
) {
  return withUserDb(userId, async (tx) => {
    // 1. Check and promote buffer states
    const now = new Date();
    const waitingApps = await tx.jobApplication.findMany({
      where: {
        userId,
        stage: { in: ["WAITING_FU1", "WAITING_FU2", "WAITING_FU3"] },
        nextActionAt: { lte: now },
      },
    });

    for (const app of waitingApps) {
      const promotedStage = shouldPromoteFollowUp(app.stage as ApplicationStage, app.nextActionAt, now);
      if (promotedStage) {
        await tx.jobApplication.update({
          where: { id: app.id },
          data: { stage: promotedStage },
        });
      }
    }

    // 2. Fetch all user applications
    const allApps = await tx.jobApplication.findMany({
      where: {
        userId,
        OR: [{ stage: { not: "TO_APPLY" } }, { listingCheckedAt: recentlyChecked() }],
        stage: filters?.stage ? filters.stage : undefined,
        company: filters?.categories && filters.categories.length > 0 ? { category: { in: filters.categories } } : undefined,
      },
      include: {
        company: true,
      },
      orderBy: [{ stage: "asc" }, { nextActionAt: "asc" }, { createdAt: "desc" }],
    });

    // 3. Filter by Location & Eligibility Parent Filter
    const locFilter = filters?.locationFilter || "ALL_INDIA_ELIGIBLE";
    const filteredApps = allApps.map(app => {
      if (!app.jobLocation) return app;
      const { isIndiaBased, offersRemoteIndia, offersRelocation } = classifyJobLocation(app.jobLocation, app.jobTitle);
      return { ...app, company: { ...app.company, isIndiaBased, offersRemoteIndia, offersRelocation } };
    }).filter(app => matchesLocationFilter(app.company, locFilter));

    // Sort India jobs to the top on priority by default
    filteredApps.sort((a, b) => {
      if (a.stage === b.stage) {
        const scoreA = scoreLiveJobPriority({
          isIndiaBased: a.company.isIndiaBased,
          offersRemoteIndia: a.company.offersRemoteIndia,
          offersRelocation: a.company.offersRelocation,
          postedAt: a.postedAt || a.createdAt,
        });
        const scoreB = scoreLiveJobPriority({
          isIndiaBased: b.company.isIndiaBased,
          offersRemoteIndia: b.company.offersRemoteIndia,
          offersRelocation: b.company.offersRelocation,
          postedAt: b.postedAt || b.createdAt,
        });
        if (scoreB !== scoreA) {
          return scoreB - scoreA;
        }
        const timeA = a.postedAt ? new Date(a.postedAt).getTime() : new Date(a.createdAt).getTime();
        const timeB = b.postedAt ? new Date(b.postedAt).getTime() : new Date(b.createdAt).getTime();
        return timeB - timeA;
      }
      return 0;
    });

    // 4. Compute badge counts from filteredApps
    const toApplyCount = filteredApps.filter((a) => a.stage === "TO_APPLY").length;
    const fu1Count = filteredApps.filter((a) => a.stage === "FOLLOW_UP_1" || (a.stage === "WAITING_FU1" && a.nextActionAt && a.nextActionAt <= now)).length;
    const fu2Count = filteredApps.filter((a) => a.stage === "FOLLOW_UP_2" || (a.stage === "WAITING_FU2" && a.nextActionAt && a.nextActionAt <= now)).length;
    const fu3Count = filteredApps.filter((a) => a.stage === "FOLLOW_UP_3" || (a.stage === "WAITING_FU3" && a.nextActionAt && a.nextActionAt <= now)).length;
    const repliedCount = filteredApps.filter((a) => a.stage === "REPLIED").length;
    const closedCount = filteredApps.filter((a) => a.stage === "CLOSED").length;

    const userSettings = await tx.userSettings.findUnique({
      where: { userId },
      select: { timezone: true },
    });
    const tz = userSettings?.timezone || "Asia/Kolkata";
    const todayLocalDate = todayIn(tz);
    const todayAppliedCount = allApps.filter(
      (a) => a.appliedAt && todayIn(tz, a.appliedAt) === todayLocalDate
    ).length;

    return {
      applications: filteredApps.map(app => ({ ...app, hrEmail: app.listingCheckedAt ? app.hrEmail : "" })),
      counts: {
        toApply: toApplyCount,
        followUp1: fu1Count,
        followUp2: fu2Count,
        followUp3: fu3Count,
        replied: repliedCount,
        closed: closedCount,
        todayApplied: todayAppliedCount,
      },
    };
  });
}

async function requirePublishedRecipient(app: {
  company: { name: string }; externalJobId: string | null; jobUrl: string | null; hrEmail: string;
}) {
  if (!await confirmsApplicationRecipient(app.company.name, app.externalJobId, app.jobUrl, app.hrEmail)) {
    throw new ApiError(409, "CONTACT_UNCONFIRMED", "The employer posting could not confirm this application email. Use the job portal.");
  }
}

export async function getJobEmailDraftForApp(
  user: AppUser,
  applicationId: string
): Promise<EmailDraft> {
  const application = await withUserDb(user.id, (tx) =>
    tx.jobApplication.findUnique({
      where: { id: applicationId },
      include: { company: true },
    })
  );

  if (!application || application.userId !== user.id) {
    throw new ApiError(404, "NOT_FOUND", "Application not found");
  }

  if (!application.listingCheckedAt || !application.hrEmail) {
    throw new ApiError(409, "CONTACT_UNCONFIRMED", "No published application email is available. Use the job portal.");
  }
  const resume = await getUserResume(user.id);
  const candidate = await getCandidateProfile(user.id);
  const candidateName = user.displayName || user.name || "Software Engineer";

  let stageKey: "APPLY" | "FOLLOW_UP_1" | "FOLLOW_UP_2" | "FOLLOW_UP_3" = "APPLY";
  if (application.stage === "FOLLOW_UP_1" || application.stage === "WAITING_FU1") {
    stageKey = "FOLLOW_UP_1";
  } else if (application.stage === "FOLLOW_UP_2" || application.stage === "WAITING_FU2") {
    stageKey = "FOLLOW_UP_2";
  } else if (application.stage === "FOLLOW_UP_3" || application.stage === "WAITING_FU3") {
    stageKey = "FOLLOW_UP_3";
  }

  const skills = (resume?.skillsJson as string[]) || [];

  return generateJobEmailDraft({
    stage: stageKey,
    candidateName,
    candidateEmail: candidate.email || undefined,
    jobTitle: application.jobTitle,
    companyName: application.company.name,
    hrEmail: application.hrEmail,
    parsedResume: resume?.parsedText,
    skills,
    experienceLevel: candidate.experienceLevel,
    isIndiaBased: application.company.isIndiaBased,
    offersRemoteIndia: application.company.offersRemoteIndia,
    offersRelocation: application.company.offersRelocation,
    companyCategory: application.company.category,
  });
}

export async function applyToJob(
  user: AppUser,
  applicationId: string,
  customSubject?: string,
  customBody?: string
) {
  // 1. Strict Resume Check: Do not allow applying without a resume!
  const resume = await getUserResume(user.id);
  if (!resume || !resume.parsedText?.trim()) {
    throw new ApiError(
      400,
      "RESUME_REQUIRED",
      "You must upload your resume document (.pdf, .doc, .docx, .txt) before applying to jobs."
    );
  }

  // 2. Candidate Contact Email Check: Require email for replies!
  const candidate = await getCandidateProfile(user.id);
  const senderEmail = candidate.email;
  if (!senderEmail) {
    throw new ApiError(
      400,
      "EMAIL_REQUIRED",
      "Please provide your contact email address before applying so hiring teams can respond directly to you."
    );
  }

  const application = await withUserDb(user.id, (tx) =>
    tx.jobApplication.findUnique({
      where: { id: applicationId },
      include: { company: true },
    })
  );

  if (!application || application.userId !== user.id) {
    throw new ApiError(404, "NOT_FOUND", "Application not found");
  }

  if (application.appliedAt || application.stage !== "TO_APPLY") throw new ApiError(409, "ALREADY_APPLIED", "This application is no longer awaiting submission.");
  await requirePublishedRecipient(application);

  // Generate email if not provided
  const emailDraft = customSubject && customBody
    ? { subject: customSubject, body: customBody, stage: "APPLY" }
    : await getJobEmailDraftForApp(user, applicationId);

  const resumeFileName = resume.fileUrl ? resume.fileUrl.split("/").pop() || "Resume.pdf" : "Resume.pdf";

  // Dispatch through the connected sender mailbox.
  const dispatchResult = await sendDirectEmail({
    userId: user.id,
    to: application.hrEmail,
    subject: emailDraft.subject,
    body: emailDraft.body,
    resume: {
      fileUrl: resume.fileUrl,
      parsedText: resume.parsedText,
      fileData: resume.fileData,
      mimeType: resume.mimeType,
    },
  });

  const now = new Date();
  // Directly move to Follow-Up 1, locked for 4 days!
  const nextActionAt = new Date(now.getTime() + 4 * 24 * 60 * 60 * 1000);

  const existingLogs = (application.logs as Array<Record<string, unknown>>) || [];
  const updatedLogs = [
    ...existingLogs,
    {
      action: "APPLY_SENT",
      stage: "APPLY",
      subject: emailDraft.subject,
      body: emailDraft.body,
      candidateEmail: dispatchResult.fromEmail || senderEmail,
      replyTo: dispatchResult.fromEmail || senderEmail,
      resumeAttached: resumeFileName,
      dispatchedAt: dispatchResult.dispatchedAt,
      messageId: dispatchResult.messageId,
      provider: dispatchResult.provider,
    },
  ];

  const updated = await withUserDb(user.id, (tx) =>
    tx.jobApplication.update({
      where: { id: applicationId },
      data: {
        stage: "FOLLOW_UP_1",
        appliedAt: now,
        nextActionAt, // Locked for 4 days
        emailThreadId: dispatchResult.messageId,
        logs: updatedLogs as Prisma.InputJsonValue,
      },
      include: { company: true },
    })
  );

  // Sync today's applied count with user's active JOB_APPLY task
  const todayLocalDate = todayIn(user.timezone);
  const recentApplications = await withUserDb(user.id, (tx) =>
    tx.jobApplication.findMany({
      where: {
        userId: user.id,
        appliedAt: { not: null },
      },
      select: { appliedAt: true },
    })
  );
  const todayAppliedCount = recentApplications.filter(
    (app) => app.appliedAt && todayIn(user.timezone, app.appliedAt) === todayLocalDate
  ).length;

  await withUserDb(user.id, (tx) =>
    syncFeatureTaskCompletion(tx, user.id, "JOB_APPLY", todayLocalDate, todayAppliedCount)
  ).catch((err) =>
    console.warn("[Job Engine] Failed to sync JOB_APPLY task completion", err)
  );

  // Immediately backfill fresh jobs into TO_APPLY
  await backfillApplications(user.id).catch((err) =>
    console.warn("[Job Engine] Backfill after apply notice", err)
  );

  return updated;
}

export async function sendJobFollowUp(
  user: AppUser,
  applicationId: string,
  targetStage: "FOLLOW_UP_1" | "FOLLOW_UP_2" | "FOLLOW_UP_3",
  customSubject?: string,
  customBody?: string
) {
  const application = await withUserDb(user.id, (tx) =>
    tx.jobApplication.findUnique({
      where: { id: applicationId },
      include: { company: true },
    })
  );

  if (!application || application.userId !== user.id) {
    throw new ApiError(404, "NOT_FOUND", "Application not found");
  }

  if (!application.appliedAt) {
    throw new ApiError(400, "NOT_APPLIED", "Application must be in applied state first");
  }

  if (application.stage !== targetStage && application.stage !== `WAITING_FU${targetStage.slice(-1)}`) {
    throw new ApiError(409, "STAGE_CHANGED", "Refresh the application to see its current follow-up stage.");
  }
  const now = new Date();

  // Enforce Time-Lock: check if enough days have passed for this specific company!
  if (application.nextActionAt && now < new Date(application.nextActionAt)) {
    const daysLeft = Math.ceil(
      (new Date(application.nextActionAt).getTime() - now.getTime()) / (24 * 60 * 60 * 1000)
    );
    throw new ApiError(
      400,
      "STAGE_LOCKED",
      `Follow-up is locked for this company. Please wait ${daysLeft} more day(s) until ${new Date(
        application.nextActionAt
      ).toLocaleDateString()} to follow up.`
    );
  }

  await requirePublishedRecipient(application);

  // Get candidate email
  const candidate = await getCandidateProfile(user.id);
  const senderEmail = candidate.email;

  // Generate or use custom email
  const emailDraft = customSubject && customBody
    ? { subject: customSubject, body: customBody, stage: targetStage }
    : await getJobEmailDraftForApp(user, applicationId);

  const dispatchResult = await sendDirectEmail({
    userId: user.id,
    to: application.hrEmail,
    subject: emailDraft.subject,
    body: emailDraft.body,
    threadId: application.emailThreadId,
    isFollowUp: true,
  });

  // Calculate next stage transition:
  // After Follow-Up 1 -> moves to Follow-Up 2, locked until Day 10 from initial application!
  // After Follow-Up 2 -> moves to Follow-Up 3, locked until Day 15 from initial application!
  // After Follow-Up 3 -> moves to CLOSED
  const appliedAt = application.appliedAt || now;
  let nextStage: string = "FOLLOW_UP_2";
  let nextActionAt: Date | null = null;

  if (targetStage === "FOLLOW_UP_1") {
    nextStage = "FOLLOW_UP_2";
    nextActionAt = new Date(appliedAt.getTime() + 10 * 24 * 60 * 60 * 1000); // 10 days from apply
  } else if (targetStage === "FOLLOW_UP_2") {
    nextStage = "FOLLOW_UP_3";
    nextActionAt = new Date(appliedAt.getTime() + 15 * 24 * 60 * 60 * 1000); // 15 days from apply
  } else {
    nextStage = "CLOSED";
    nextActionAt = null;
  }

  const existingLogs = (application.logs as Array<Record<string, unknown>>) || [];
  const updatedLogs = [
    ...existingLogs,
    {
      action: `${targetStage}_SENT`,
      stage: targetStage,
      subject: emailDraft.subject,
      body: emailDraft.body,
      candidateEmail: dispatchResult.fromEmail || senderEmail,
      replyTo: dispatchResult.fromEmail || senderEmail,
      dispatchedAt: dispatchResult.dispatchedAt,
      messageId: dispatchResult.messageId,
      provider: dispatchResult.provider,
    },
  ];

  return withUserDb(user.id, (tx) =>
    tx.jobApplication.update({
      where: { id: applicationId },
      data: {
        stage: nextStage,
        nextActionAt,
        logs: updatedLogs as Prisma.InputJsonValue,
      },
      include: { company: true },
    })
  );
}

export async function logHrReply(userId: string, applicationId: string, replyNote?: string) {
  const application = await withUserDb(userId, (tx) =>
    tx.jobApplication.findUnique({
      where: { id: applicationId },
    })
  );

  if (!application || application.userId !== userId) {
    throw new ApiError(404, "NOT_FOUND", "Application not found");
  }

  const existingLogs = (application.logs as Array<Record<string, unknown>>) || [];
  const updatedLogs = [
    ...existingLogs,
    {
      action: "HR_REPLIED",
      timestamp: new Date().toISOString(),
      note: replyNote?.trim() || "HR response received. Sequence paused.",
    },
  ];

  return withUserDb(userId, (tx) =>
    tx.jobApplication.update({
      where: { id: applicationId },
      data: {
        stage: "REPLIED",
        nextActionAt: null, // Cancel all future follow-ups
        logs: updatedLogs as Prisma.InputJsonValue,
      },
      include: { company: true },
    })
  );
}

export async function toggleAutoSend(userId: string, applicationId: string, autoSend: boolean) {
  return withUserDb(userId, (tx) =>
    tx.jobApplication.update({
      where: { id: applicationId },
      data: { autoSend },
      include: { company: true },
    })
  );
}

/** Inngest Pipeline Advancement Worker: Evaluates promotions and auto-dispatches follow-ups */
export async function advanceJobPipeline(): Promise<{ promotedCount: number; autoSentCount: number }> {
  const now = new Date();
  let promoted = 0;
  let autoSent = 0;

  const dueApps = await systemDb.jobApplication.findMany({
    where: {
      stage: { in: ["WAITING_FU1", "WAITING_FU2", "WAITING_FU3"] },
      nextActionAt: { lte: now },
    },
    include: {
      user: {
        select: { id: true, name: true, settings: { select: { displayName: true } } },
      },
      company: true,
    },
  });

  for (const app of dueApps) {
    const promotedStage = shouldPromoteFollowUp(app.stage as ApplicationStage, app.nextActionAt, now);
    if (!promotedStage) continue;

    await systemDb.jobApplication.update({
      where: { id: app.id },
      data: { stage: promotedStage },
    });
    promoted++;

    // If autoSend is enabled, automatically dispatch the follow-up!
    if (app.autoSend && app.appliedAt) {
      try {
        await requirePublishedRecipient(app);
        const candidateName = app.user?.settings?.displayName || app.user?.name || "Software Engineer";
        const resume = await systemDb.userResume.findUnique({ where: { userId: app.userId } });
        const skills = (resume?.skillsJson as string[]) || [];

        const draft = await generateJobEmailDraft({
          stage: promotedStage as "FOLLOW_UP_1" | "FOLLOW_UP_2" | "FOLLOW_UP_3",
          candidateName,
          jobTitle: app.jobTitle,
          companyName: app.company.name,
          hrEmail: app.hrEmail,
          parsedResume: resume?.parsedText,
          skills,
        });

        const dispatchResult = await sendDirectEmail({
          userId: app.userId,
          to: app.hrEmail,
          subject: draft.subject,
          body: draft.body,
          threadId: app.emailThreadId,
          isFollowUp: true,
          useSystemDb: true,
        });

        const nextTransition = calculateNextStageTransition(promotedStage, app.appliedAt);
        const existingLogs = (app.logs as Array<Record<string, unknown>>) || [];
        const updatedLogs = [
          ...existingLogs,
          {
            action: `AUTO_${promotedStage}_SENT`,
            stage: promotedStage,
            subject: draft.subject,
            body: draft.body,
            candidateEmail: dispatchResult.fromEmail,
            dispatchedAt: dispatchResult.dispatchedAt,
            messageId: dispatchResult.messageId,
            provider: dispatchResult.provider,
          },
        ];

        await systemDb.jobApplication.update({
          where: { id: app.id },
          data: {
            stage: nextTransition.nextStage,
            nextActionAt: nextTransition.nextActionAt,
            logs: updatedLogs as Prisma.InputJsonValue,
          },
        });

        autoSent++;
      } catch (err) {
        console.warn(`[Job Engine] Auto-send failed for app ${app.id}`, err);
      }
    }
  }

  return { promotedCount: promoted, autoSentCount: autoSent };
}
