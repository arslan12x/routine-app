import {
  isEngineeringRole,
  classifyJobLocation,
  scoreLiveJobPriority,
  compareLiveJobsPriority,
  type RawLiveJob,
  type NormalizedLiveJob,
} from "@/lib/domain/live-jobs";
import {
  inferExperienceLevelFromTitle,
  type CandidateExperienceLevel,
  type CompanyCategory,
} from "@/lib/domain/jobs";
import { publishedApplicationEmail, eligiblePosting } from "@/lib/domain/live-jobs";

export interface AtsCompanyTarget {
  name: string;
  category: CompanyCategory;
  atsProvider: "GREENHOUSE" | "LEVER" | "ASHBY";
  atsSlug: string;
  websiteUrl: string;
  isIndiaBased: boolean;
  offersRemoteIndia: boolean;
  offersRelocation: boolean;
}

/**
 * Strips HTML tags, decodes common entities, and normalizes text for clean ATS comparison.
 */
export function stripHtmlTags(html?: string | null): string {
  if (!html) return "";
  return html
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, "")
    .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, "")
    .replace(/<\/?[a-z][^>]*>/gi, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 6000);
}

/**
 * Infers company category dynamically from company metadata or description.
 */
export function inferCompanyCategoryFromMeta(
  companyName: string,
  description?: string,
  tags?: string[]
): CompanyCategory {
  const text = `${companyName} ${description || ""} ${(tags || []).join(" ")}`.toLowerCase();

  // 1. High-growth Startups (YC, Seed/Series funding, Fintech, Early-stage SaaS)
  if (/\b(unicorn|y combinator|yc|seed|series [a-e]|hypergrowth|fintech|startup|saas app)\b/i.test(text)) {
    return "STARTUP";
  }

  // 2. Mid-Market IT & Multinational Enterprise Product Firms
  if (/\b(multinational|corporation|enterprise solutions|persistent|nagarro|thoughtworks|epam|globallogic|it services and enterprise)\b/i.test(text)) {
    return "MID_MNC";
  }

  // 3. Boutique Consultancies, Digital Agencies & Software Houses
  if (/\b(agency|consulting|consultancy|boutique|studio|software house|solutions partner|contracting)\b/i.test(text)) {
    return "SMALL_SCALE";
  }

  return "STARTUP";
}

/**
 * Broad IT ATS Directory: Startups, Mid-Market IT, Small-Scale Agencies, Big MNCs, and Global Tech.
 */
export const ATS_COMPANY_TARGETS: AtsCompanyTarget[] = [
  // 1. STARTUP (Indian Startups & Growth-Stage Tech)
  {
    name: "Razorpay",
    category: "STARTUP",
    atsProvider: "GREENHOUSE",
    atsSlug: "razorpaysoftwareprivatelimited",
    websiteUrl: "https://razorpay.com/jobs",
    isIndiaBased: true,
    offersRemoteIndia: true,
    offersRelocation: false,
  },
  {
    name: "Postman",
    category: "STARTUP",
    atsProvider: "GREENHOUSE",
    atsSlug: "postman",
    websiteUrl: "https://www.postman.com/company/careers/",
    isIndiaBased: true,
    offersRemoteIndia: true,
    offersRelocation: false,
  },
  {
    name: "BrowserStack",
    category: "STARTUP",
    atsProvider: "LEVER",
    atsSlug: "browserstack",
    websiteUrl: "https://browserstack.com/careers",
    isIndiaBased: true,
    offersRemoteIndia: true,
    offersRelocation: false,
  },
  {
    name: "Hasura",
    category: "STARTUP",
    atsProvider: "GREENHOUSE",
    atsSlug: "hasura",
    websiteUrl: "https://hasura.io/careers",
    isIndiaBased: true,
    offersRemoteIndia: true,
    offersRelocation: false,
  },
  {
    name: "CleverTap",
    category: "STARTUP",
    atsProvider: "GREENHOUSE",
    atsSlug: "clevertap",
    websiteUrl: "https://clevertap.com/careers/",
    isIndiaBased: true,
    offersRemoteIndia: true,
    offersRelocation: false,
  },
  {
    name: "Chargebee",
    category: "STARTUP",
    atsProvider: "GREENHOUSE",
    atsSlug: "chargebee",
    websiteUrl: "https://www.chargebee.com/careers/",
    isIndiaBased: true,
    offersRemoteIndia: true,
    offersRelocation: false,
  },
  {
    name: "Groww",
    category: "STARTUP",
    atsProvider: "GREENHOUSE",
    atsSlug: "groww",
    websiteUrl: "https://groww.in/careers",
    isIndiaBased: true,
    offersRemoteIndia: true,
    offersRelocation: false,
  },
  {
    name: "Cred",
    category: "STARTUP",
    atsProvider: "GREENHOUSE",
    atsSlug: "dreamplug",
    websiteUrl: "https://cred.club/careers",
    isIndiaBased: true,
    offersRemoteIndia: false,
    offersRelocation: false,
  },
  {
    name: "Meesho",
    category: "STARTUP",
    atsProvider: "GREENHOUSE",
    atsSlug: "meesho",
    websiteUrl: "https://www.meesho.io/jobs",
    isIndiaBased: true,
    offersRemoteIndia: true,
    offersRelocation: false,
  },
  {
    name: "Zepto",
    category: "STARTUP",
    atsProvider: "GREENHOUSE",
    atsSlug: "zepto",
    websiteUrl: "https://www.zeptonow.com/careers",
    isIndiaBased: true,
    offersRemoteIndia: false,
    offersRelocation: false,
  },
  {
    name: "Slice",
    category: "STARTUP",
    atsProvider: "GREENHOUSE",
    atsSlug: "slice",
    websiteUrl: "https://www.sliceit.com/careers",
    isIndiaBased: true,
    offersRemoteIndia: false,
    offersRelocation: false,
  },
  {
    name: "Jupiter",
    category: "STARTUP",
    atsProvider: "LEVER",
    atsSlug: "jupiter",
    websiteUrl: "https://jupiter.money/careers",
    isIndiaBased: true,
    offersRemoteIndia: true,
    offersRelocation: false,
  },
  {
    name: "Sprinto",
    category: "STARTUP",
    atsProvider: "ASHBY",
    atsSlug: "sprinto",
    websiteUrl: "https://sprinto.com/careers/",
    isIndiaBased: true,
    offersRemoteIndia: true,
    offersRelocation: false,
  },
  {
    name: "Toplyne",
    category: "STARTUP",
    atsProvider: "ASHBY",
    atsSlug: "toplyne",
    websiteUrl: "https://www.toplyne.io/careers",
    isIndiaBased: true,
    offersRemoteIndia: true,
    offersRelocation: false,
  },
  {
    name: "Rocketlane",
    category: "STARTUP",
    atsProvider: "GREENHOUSE",
    atsSlug: "rocketlane",
    websiteUrl: "https://www.rocketlane.com/careers",
    isIndiaBased: true,
    offersRemoteIndia: true,
    offersRelocation: false,
  },
  {
    name: "Freshworks",
    category: "STARTUP",
    atsProvider: "GREENHOUSE",
    atsSlug: "freshworks",
    websiteUrl: "https://www.freshworks.com/company/careers/",
    isIndiaBased: true,
    offersRemoteIndia: true,
    offersRelocation: false,
  },
  {
    name: "Darwinbox",
    category: "STARTUP",
    atsProvider: "GREENHOUSE",
    atsSlug: "darwinbox",
    websiteUrl: "https://darwinbox.com/careers",
    isIndiaBased: true,
    offersRemoteIndia: false,
    offersRelocation: false,
  },
  {
    name: "Whatfix",
    category: "STARTUP",
    atsProvider: "GREENHOUSE",
    atsSlug: "whatfix",
    websiteUrl: "https://whatfix.com/careers/",
    isIndiaBased: true,
    offersRemoteIndia: true,
    offersRelocation: false,
  },
  {
    name: "HighRadius",
    category: "STARTUP",
    atsProvider: "GREENHOUSE",
    atsSlug: "highradius",
    websiteUrl: "https://www.highradius.com/careers/",
    isIndiaBased: true,
    offersRemoteIndia: false,
    offersRelocation: false,
  },
  {
    name: "Mindtickle",
    category: "STARTUP",
    atsProvider: "LEVER",
    atsSlug: "mindtickle",
    websiteUrl: "https://www.mindtickle.com/careers/",
    isIndiaBased: true,
    offersRemoteIndia: true,
    offersRelocation: false,
  },
  {
    name: "Druva",
    category: "STARTUP",
    atsProvider: "GREENHOUSE",
    atsSlug: "druva",
    websiteUrl: "https://www.druva.com/about/careers/",
    isIndiaBased: true,
    offersRemoteIndia: true,
    offersRelocation: false,
  },
  {
    name: "Icertis",
    category: "STARTUP",
    atsProvider: "GREENHOUSE",
    atsSlug: "icertis",
    websiteUrl: "https://www.icertis.com/company/careers/",
    isIndiaBased: true,
    offersRemoteIndia: true,
    offersRelocation: false,
  },

  // 2. MID-MARKET IT & ENGINEERING PRODUCT FIRMS (MID_MNC)
  {
    name: "Thoughtworks",
    category: "MID_MNC",
    atsProvider: "GREENHOUSE",
    atsSlug: "thoughtworks",
    websiteUrl: "https://www.thoughtworks.com/careers",
    isIndiaBased: true,
    offersRemoteIndia: true,
    offersRelocation: false,
  },
  {
    name: "EPAM Systems",
    category: "MID_MNC",
    atsProvider: "GREENHOUSE",
    atsSlug: "epam",
    websiteUrl: "https://www.epam.com/careers",
    isIndiaBased: true,
    offersRemoteIndia: true,
    offersRelocation: true,
  },
  {
    name: "Persistent Systems",
    category: "MID_MNC",
    atsProvider: "GREENHOUSE",
    atsSlug: "persistent",
    websiteUrl: "https://www.persistent.com/careers/",
    isIndiaBased: true,
    offersRemoteIndia: true,
    offersRelocation: false,
  },
  {
    name: "Nagarro",
    category: "MID_MNC",
    atsProvider: "GREENHOUSE",
    atsSlug: "nagarro",
    websiteUrl: "https://www.nagarro.com/en/careers",
    isIndiaBased: true,
    offersRemoteIndia: true,
    offersRelocation: false,
  },
  {
    name: "GlobalLogic",
    category: "MID_MNC",
    atsProvider: "LEVER",
    atsSlug: "globallogic",
    websiteUrl: "https://www.globallogic.com/careers/",
    isIndiaBased: true,
    offersRemoteIndia: true,
    offersRelocation: false,
  },
  {
    name: "Cimpress India",
    category: "MID_MNC",
    atsProvider: "GREENHOUSE",
    atsSlug: "cimpress",
    websiteUrl: "https://cimpress.com/careers/",
    isIndiaBased: true,
    offersRemoteIndia: true,
    offersRelocation: false,
  },
  {
    name: "Media.net",
    category: "MID_MNC",
    atsProvider: "GREENHOUSE",
    atsSlug: "medianet",
    websiteUrl: "https://www.media.net/careers",
    isIndiaBased: true,
    offersRemoteIndia: true,
    offersRelocation: false,
  },
  {
    name: "InMobi",
    category: "MID_MNC",
    atsProvider: "GREENHOUSE",
    atsSlug: "inmobi",
    websiteUrl: "https://www.inmobi.com/company/careers/",
    isIndiaBased: true,
    offersRemoteIndia: true,
    offersRelocation: false,
  },
  {
    name: "Zoho",
    category: "MID_MNC",
    atsProvider: "GREENHOUSE",
    atsSlug: "zoho",
    websiteUrl: "https://www.zoho.com/careers/",
    isIndiaBased: true,
    offersRemoteIndia: false,
    offersRelocation: false,
  },
  {
    name: "Amagi",
    category: "MID_MNC",
    atsProvider: "GREENHOUSE",
    atsSlug: "amagi",
    websiteUrl: "https://www.amagi.com/careers",
    isIndiaBased: true,
    offersRemoteIndia: true,
    offersRelocation: false,
  },
  {
    name: "MoEngage",
    category: "MID_MNC",
    atsProvider: "GREENHOUSE",
    atsSlug: "moengage",
    websiteUrl: "https://www.moengage.com/careers/",
    isIndiaBased: true,
    offersRemoteIndia: true,
    offersRelocation: false,
  },
  {
    name: "Gupshup",
    category: "MID_MNC",
    atsProvider: "LEVER",
    atsSlug: "gupshup",
    websiteUrl: "https://www.gupshup.io/careers",
    isIndiaBased: true,
    offersRemoteIndia: true,
    offersRelocation: false,
  },
  {
    name: "Publicis Sapient",
    category: "MID_MNC",
    atsProvider: "GREENHOUSE",
    atsSlug: "publicissapient",
    websiteUrl: "https://careers.publicissapient.com",
    isIndiaBased: true,
    offersRemoteIndia: true,
    offersRelocation: false,
  },

  // 3. SMALL-SCALE & BOUTIQUE CONSULTANCIES (SMALL_SCALE)
  {
    name: "Axelerant",
    category: "SMALL_SCALE",
    atsProvider: "ASHBY",
    atsSlug: "axelerant",
    websiteUrl: "https://www.axelerant.com/careers",
    isIndiaBased: true,
    offersRemoteIndia: true,
    offersRelocation: false,
  },
  {
    name: "Thoughtbot",
    category: "SMALL_SCALE",
    atsProvider: "GREENHOUSE",
    atsSlug: "thoughtbot",
    websiteUrl: "https://thoughtbot.com/jobs",
    isIndiaBased: false,
    offersRemoteIndia: true,
    offersRelocation: false,
  },
  {
    name: "Formidable",
    category: "SMALL_SCALE",
    atsProvider: "LEVER",
    atsSlug: "formidable",
    websiteUrl: "https://formidable.com/careers/",
    isIndiaBased: false,
    offersRemoteIndia: true,
    offersRelocation: false,
  },
  {
    name: "NearForm",
    category: "SMALL_SCALE",
    atsProvider: "GREENHOUSE",
    atsSlug: "nearform",
    websiteUrl: "https://www.nearform.com/careers/",
    isIndiaBased: false,
    offersRemoteIndia: true,
    offersRelocation: false,
  },
  {
    name: "Saeloun",
    category: "SMALL_SCALE",
    atsProvider: "ASHBY",
    atsSlug: "saeloun",
    websiteUrl: "https://www.saeloun.com/careers",
    isIndiaBased: true,
    offersRemoteIndia: true,
    offersRelocation: false,
  },
  {
    name: "Josh Software",
    category: "SMALL_SCALE",
    atsProvider: "LEVER",
    atsSlug: "joshsoftware",
    websiteUrl: "https://joshsoftware.com/careers",
    isIndiaBased: true,
    offersRemoteIndia: true,
    offersRelocation: false,
  },
  {
    name: "ColoredCow",
    category: "SMALL_SCALE",
    atsProvider: "ASHBY",
    atsSlug: "coloredcow",
    websiteUrl: "https://coloredcow.com/careers/",
    isIndiaBased: true,
    offersRemoteIndia: true,
    offersRelocation: false,
  },
  {
    name: "Simform",
    category: "SMALL_SCALE",
    atsProvider: "LEVER",
    atsSlug: "simform",
    websiteUrl: "https://www.simform.com/careers/",
    isIndiaBased: true,
    offersRemoteIndia: true,
    offersRelocation: false,
  },

  // 4. BIG MNC (Top MNCs with major India Engineering Hubs)
  {
    name: "Microsoft India",
    category: "BIG_MNC",
    atsProvider: "GREENHOUSE",
    atsSlug: "microsoft",
    websiteUrl: "https://www.microsoft.com",
    isIndiaBased: true,
    offersRemoteIndia: true,
    offersRelocation: true,
  },
  {
    name: "Cisco India",
    category: "BIG_MNC",
    atsProvider: "GREENHOUSE",
    atsSlug: "cisco",
    websiteUrl: "https://www.cisco.com",
    isIndiaBased: true,
    offersRemoteIndia: false,
    offersRelocation: false,
  },

  // 5. BIG SHARKS (Decacorns & Global Titans with India Hubs)
  {
    name: "Stripe",
    category: "BIG_SHARKS",
    atsProvider: "GREENHOUSE",
    atsSlug: "stripe",
    websiteUrl: "https://stripe.com/jobs",
    isIndiaBased: true,
    offersRemoteIndia: true,
    offersRelocation: false,
  },
  {
    name: "Databricks",
    category: "BIG_SHARKS",
    atsProvider: "GREENHOUSE",
    atsSlug: "databricks",
    websiteUrl: "https://www.databricks.com/company/careers",
    isIndiaBased: true,
    offersRemoteIndia: true,
    offersRelocation: false,
  },
  {
    name: "Atlassian",
    category: "BIG_SHARKS",
    atsProvider: "GREENHOUSE",
    atsSlug: "atlassian",
    websiteUrl: "https://www.atlassian.com/company/careers",
    isIndiaBased: true,
    offersRemoteIndia: true,
    offersRelocation: false,
  },

  // 6. ACTIVELY HIRING DEVELOPER PLATFORMS
  {
    name: "Vercel",
    category: "ACTIVELY_HIRING",
    atsProvider: "GREENHOUSE",
    atsSlug: "vercel",
    websiteUrl: "https://vercel.com/careers",
    isIndiaBased: false,
    offersRemoteIndia: true,
    offersRelocation: false,
  },
  {
    name: "Supabase",
    category: "ACTIVELY_HIRING",
    atsProvider: "ASHBY",
    atsSlug: "supabase",
    websiteUrl: "https://supabase.com/careers",
    isIndiaBased: false,
    offersRemoteIndia: true,
    offersRelocation: false,
  },

  // 7. FOREIGN & REMOTE INTERNATIONAL (Hiring from India or Relocation)
  {
    name: "GitLab",
    category: "FOREIGN",
    atsProvider: "GREENHOUSE",
    atsSlug: "gitlab",
    websiteUrl: "https://gitlab.com",
    isIndiaBased: false,
    offersRemoteIndia: true,
    offersRelocation: false,
  },
  {
    name: "Canonical",
    category: "FOREIGN",
    atsProvider: "GREENHOUSE",
    atsSlug: "canonical",
    websiteUrl: "https://canonical.com/careers",
    isIndiaBased: false,
    offersRemoteIndia: true,
    offersRelocation: true,
  },
  {
    name: "Automattic",
    category: "FOREIGN",
    atsProvider: "GREENHOUSE",
    atsSlug: "automattic",
    websiteUrl: "https://automattic.com/work-with-us/",
    isIndiaBased: false,
    offersRemoteIndia: true,
    offersRelocation: false,
  },
  {
    name: "DuckDuckGo",
    category: "FOREIGN",
    atsProvider: "GREENHOUSE",
    atsSlug: "duckduckgo",
    websiteUrl: "https://duckduckgo.com/hiring",
    isIndiaBased: false,
    offersRemoteIndia: true,
    offersRelocation: false,
  },
  {
    name: "Booking.com",
    category: "FOREIGN",
    atsProvider: "GREENHOUSE",
    atsSlug: "booking",
    websiteUrl: "https://www.booking.com",
    isIndiaBased: false,
    offersRemoteIndia: false,
    offersRelocation: true,
  },
];

// -----------------------------------------------------------------------------
// Public ATS Fetchers (Greenhouse, Lever, Ashby)
// -----------------------------------------------------------------------------

export async function fetchGreenhouseJobs(
  atsSlug: string,
  companyName: string,
  category: CompanyCategory,
  checkedBoards?: string[]
): Promise<RawLiveJob[]> {
  try {
    const url = `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(atsSlug)}/jobs?content=true`;
    const res = await fetch(url, {
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
      headers: { Accept: "application/json" },
    });

    if (!res.ok) {
      if (res.status !== 404) {
        console.warn(`[LiveJobFetch] Greenhouse ${atsSlug} returned status ${res.status}`);
      }
      return [];
    }

    const data = (await res.json()) as {
      jobs?: Array<{
        id: number | string;
        title?: string;
        absolute_url?: string;
        location?: { name?: string };
        first_published?: string;
        content?: string;
      }>;
    };

    if (!Array.isArray(data.jobs)) return [];
    checkedBoards?.push(`gh-${atsSlug}-`);

    return data.jobs
      .filter((j) => j && j.id && j.title && j.absolute_url)
      .map((j) => ({
        externalId: `gh-${atsSlug}-${j.id}`,
        title: j.title!.trim(),
        url: j.absolute_url!,
        location: j.location?.name?.trim() || "Remote",
        companyName,
        companySlug: atsSlug,
        atsProvider: "GREENHOUSE" as const,
        postedAt: j.first_published ? new Date(j.first_published) : null,
        jobDescription: stripHtmlTags(j.content),
        category,
      }));
  } catch (err) {
    console.warn(`[LiveJobFetch] Greenhouse fetch failed for ${atsSlug}:`, (err as Error).message);
    return [];
  }
}

export async function fetchLeverJobs(
  atsSlug: string,
  companyName: string,
  category: CompanyCategory,
  checkedBoards?: string[]
): Promise<RawLiveJob[]> {
  try {
    const url = `https://api.lever.co/v0/postings/${encodeURIComponent(atsSlug)}?mode=json`;
    const res = await fetch(url, {
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
      headers: { Accept: "application/json" },
    });

    if (!res.ok) {
      if (res.status !== 404) {
        console.warn(`[LiveJobFetch] Lever ${atsSlug} returned status ${res.status}`);
      }
      return [];
    }

    const jobs = (await res.json()) as Array<{
      id: string;
      text?: string;
      hostedUrl?: string;
      applyUrl?: string;
      categories?: { location?: string; commitment?: string };
      descriptionPlain?: string;
      description?: string;
      createdAt?: number;
    }>;

    if (!Array.isArray(jobs)) return [];
    checkedBoards?.push(`lever-${atsSlug}-`);

    return jobs
      .filter((j) => j && j.id && (j.text || "") && (j.hostedUrl || j.applyUrl))
      .map((j) => ({
        externalId: `lever-${atsSlug}-${j.id}`,
        title: j.text!.trim(),
        url: j.hostedUrl || j.applyUrl!,
        location: j.categories?.location?.trim() || "Remote",
        companyName,
        companySlug: atsSlug,
        atsProvider: "LEVER" as const,
        postedAt: j.createdAt ? new Date(j.createdAt) : null,
        jobDescription: stripHtmlTags(j.descriptionPlain || j.description),
        category,
      }));
  } catch (err) {
    console.warn(`[LiveJobFetch] Lever fetch failed for ${atsSlug}:`, (err as Error).message);
    return [];
  }
}

export async function fetchAshbyJobs(
  atsSlug: string,
  companyName: string,
  category: CompanyCategory,
  checkedBoards?: string[]
): Promise<RawLiveJob[]> {
  try {
    const url = `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(atsSlug)}`;
    const res = await fetch(url, {
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
      headers: { Accept: "application/json" },
    });

    if (!res.ok) {
      if (res.status !== 404) {
        console.warn(`[LiveJobFetch] Ashby ${atsSlug} returned status ${res.status}`);
      }
      return [];
    }

    const data = (await res.json()) as {
      jobs?: Array<{
        id: string;
        title?: string;
        jobUrl?: string;
        location?: string;
        publishedAt?: string;
        descriptionPlain?: string;
        descriptionHtml?: string;
        isListed?: boolean;
        secondaryLocations?: Array<{ location?: string }>;
      }>;
    };

    if (!Array.isArray(data.jobs)) return [];
    checkedBoards?.push(`ashby-${atsSlug}-`);

    return data.jobs
      .filter((j) => j && j.id && j.isListed !== false && j.title && j.jobUrl)
      .map((j) => ({
        externalId: `ashby-${atsSlug}-${j.id}`,
        title: j.title!.trim(),
        url: j.jobUrl!,
        location: j.location?.trim() || j.secondaryLocations?.[0]?.location?.trim() || "Remote",
        companyName,
        companySlug: atsSlug,
        atsProvider: "ASHBY" as const,
        postedAt: j.publishedAt ? new Date(j.publishedAt) : null,
        jobDescription: stripHtmlTags(j.descriptionPlain || j.descriptionHtml),
        category,
      }));
  } catch (err) {
    console.warn(`[LiveJobFetch] Ashby fetch failed for ${atsSlug}:`, (err as Error).message);
    return [];
  }
}

// -----------------------------------------------------------------------------
// Free Open-Web IT Aggregators (Himalayas, Jobicy, RemoteOK, Remotive, Arbeitnow)
// -----------------------------------------------------------------------------

/**
 * 1. Himalayas Public Jobs API (Free, no auth required)
 * https://himalayas.app/jobs/api
 */
export async function fetchHimalayasJobs(): Promise<RawLiveJob[]> {
  try {
    const url = "https://himalayas.app/jobs/api?limit=30";
    const res = await fetch(url, {
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
      headers: { Accept: "application/json" },
    });

    if (!res.ok) {
      console.warn(`[LiveJobFetch] Himalayas returned status ${res.status}`);
      return [];
    }

    const data = (await res.json()) as {
      jobs?: Array<{
        title?: string;
        company_name?: string;
        application_url?: string;
        location?: string;
        pub_date?: string;
        description?: string;
        excerpt?: string;
        categories?: string[];
      }>;
    };

    if (!Array.isArray(data.jobs)) return [];

    return data.jobs
      .filter((j) => j && j.title && j.company_name && (j.application_url || ""))
      .map((j) => {
        const company = j.company_name!.trim();
        const category = inferCompanyCategoryFromMeta(company, j.excerpt, j.categories);
        return {
          externalId: `himalayas-${company.toLowerCase().replace(/[^a-z0-9]/g, "")}-${j.title!.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 20)}`,
          title: j.title!.trim(),
          url: j.application_url || `https://himalayas.app/jobs`,
          location: j.location?.trim() || "Unspecified",
          companyName: company,
          atsProvider: "HIMALAYAS" as const,
          postedAt: j.pub_date ? new Date(j.pub_date) : null,
          jobDescription: stripHtmlTags(j.description || j.excerpt),
          category,
        };
      });
  } catch (err) {
    console.warn("[LiveJobFetch] Himalayas fetch failed:", (err as Error).message);
    return [];
  }
}

/**
 * 2. Jobicy Public Remote Jobs API (Free, no auth required)
 * https://jobicy.com/api/v2/remote-jobs
 */
export async function fetchJobicyJobs(): Promise<RawLiveJob[]> {
  try {
    const url = "https://jobicy.com/api/v2/remote-jobs?count=40&industry=engineering";
    const res = await fetch(url, {
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
      headers: { Accept: "application/json" },
    });

    if (!res.ok) {
      console.warn(`[LiveJobFetch] Jobicy returned status ${res.status}`);
      return [];
    }

    const data = (await res.json()) as {
      jobs?: Array<{
        id: number | string;
        url?: string;
        jobTitle?: string;
        companyName?: string;
        jobDescription?: string;
        jobGeo?: string;
        pubDate?: string;
      }>;
    };

    if (!Array.isArray(data.jobs)) return [];

    return data.jobs
      .filter((j) => j && j.jobTitle && j.companyName && j.url)
      .map((j) => {
        const company = j.companyName!.trim();
        const category = inferCompanyCategoryFromMeta(company, j.jobDescription);
        return {
          externalId: `jobicy-${j.id}`,
          title: j.jobTitle!.trim(),
          url: j.url!,
          location: j.jobGeo?.trim() || "Unspecified",
          companyName: company,
          atsProvider: "JOBICY" as const,
          postedAt: j.pubDate ? new Date(j.pubDate) : null,
          jobDescription: stripHtmlTags(j.jobDescription),
          category,
        };
      });
  } catch (err) {
    console.warn("[LiveJobFetch] Jobicy fetch failed:", (err as Error).message);
    return [];
  }
}

/**
 * 3. RemoteOK Public Jobs API (Free, requires user-agent header)
 * https://remoteok.com/api
 */
export async function fetchRemoteOkJobs(): Promise<RawLiveJob[]> {
  try {
    const url = "https://remoteok.com/api";
    const res = await fetch(url, {
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
      headers: {
        Accept: "application/json",
        "User-Agent": "RoutineTracker/1.0 (IT Candidate Outreach; contact: info@routine.app)",
      },
    });

    if (!res.ok) {
      console.warn(`[LiveJobFetch] RemoteOK returned status ${res.status}`);
      return [];
    }

    const items = (await res.json()) as Array<{
      id?: string | number;
      position?: string;
      company?: string;
      url?: string;
      description?: string;
      location?: string;
      tags?: string[];
      date?: string;
    }>;

    if (!Array.isArray(items)) return [];

    // First item is legal notice / disclaimer, skip it
    return items
      .filter((j) => j && j.id && j.position && j.company && j.url)
      .filter((j) => {
        const tagStr = (j.tags || []).join(" ").toLowerCase();
        return (
          tagStr.includes("dev") ||
          tagStr.includes("engineer") ||
          tagStr.includes("software") ||
          isEngineeringRole(j.position || "")
        );
      })
      .slice(0, 30)
      .map((j) => {
        const company = j.company!.trim();
        const category = inferCompanyCategoryFromMeta(company, j.description, j.tags);
        return {
          externalId: `remoteok-${j.id}`,
          title: j.position!.trim(),
          url: j.url!.startsWith("http") ? j.url! : `https://remoteok.com${j.url}`,
          location: j.location?.trim() || "Unspecified",
          companyName: company,
          atsProvider: "REMOTEOK" as const,
          postedAt: j.date ? new Date(j.date) : null,
          jobDescription: stripHtmlTags(j.description),
          category,
        };
      });
  } catch (err) {
    console.warn("[LiveJobFetch] RemoteOK fetch failed:", (err as Error).message);
    return [];
  }
}

/**
 * 4. Remotive API (Free, open)
 */
export async function fetchRemotiveJobs(): Promise<RawLiveJob[]> {
  try {
    const url = "https://remotive.com/api/remote-jobs?category=software-dev";
    const res = await fetch(url, {
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
      headers: { Accept: "application/json" },
    });

    if (!res.ok) {
      console.warn(`[LiveJobFetch] Remotive returned status ${res.status}`);
      return [];
    }

    const data = (await res.json()) as {
      jobs?: Array<{
        id: number | string;
        url?: string;
        title?: string;
        company_name?: string;
        description?: string;
        candidate_required_location?: string;
        publication_date?: string;
      }>;
    };

    if (!Array.isArray(data.jobs)) return [];

    return data.jobs
      .filter((j) => j && j.title && j.url && j.company_name)
      .map((j) => {
        const company = j.company_name!.trim();
        const category = inferCompanyCategoryFromMeta(company, j.description);
        return {
          externalId: `remotive-${j.id}`,
          title: j.title!.trim(),
          url: j.url!,
          location: j.candidate_required_location?.trim() || "Unspecified",
          companyName: company,
          atsProvider: "REMOTIVE" as const,
          postedAt: j.publication_date ? new Date(j.publication_date) : null,
          jobDescription: stripHtmlTags(j.description),
          category,
        };
      });
  } catch (err) {
    console.warn("[LiveJobFetch] Remotive fetch failed:", (err as Error).message);
    return [];
  }
}

/**
 * 5. Arbeitnow API (Free, open)
 */
export async function fetchArbeitnowJobs(): Promise<RawLiveJob[]> {
  try {
    const url = "https://www.arbeitnow.com/api/job-board-api";
    const res = await fetch(url, {
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
      headers: { Accept: "application/json" },
    });

    if (!res.ok) {
      console.warn(`[LiveJobFetch] Arbeitnow returned status ${res.status}`);
      return [];
    }

    const data = (await res.json()) as {
      data?: Array<{
        slug?: string;
        company_name?: string;
        title?: string;
        url?: string;
        location?: string;
        description?: string;
        visa_sponsorship?: boolean;
        created_at?: number;
      }>;
    };

    if (!Array.isArray(data.data)) return [];

    return data.data
      .filter((j) => j && j.title && j.url && j.company_name)
      .map((j) => {
        const company = j.company_name!.trim();
        const visaTag = j.visa_sponsorship ? " (Visa Sponsorship)" : "";
        const category = inferCompanyCategoryFromMeta(company, j.description);
        return {
          externalId: `arbeitnow-${j.slug || j.url}`,
          title: j.title!.trim(),
          url: j.url!,
          location: `${j.location || "Remote"}${visaTag}`,
          companyName: company,
          atsProvider: "ARBEITNOW" as const,
          postedAt: j.created_at ? new Date(j.created_at * 1000) : null,
          jobDescription: stripHtmlTags(j.description),
          category,
        };
      });
  } catch (err) {
    console.warn("[LiveJobFetch] Arbeitnow fetch failed:", (err as Error).message);
    return [];
  }
}

// -----------------------------------------------------------------------------
// Orchestrated Live Job Fetching Pipeline
// -----------------------------------------------------------------------------

/**
 * Fetches live active jobs across Greenhouse, Lever, Ashby, Himalayas, Jobicy, RemoteOK, Remotive, and Arbeitnow
 * in parallel batches with concurrency control, prioritizes India jobs, and filters out non-tech / non-India roles.
 */
export async function fetchAllActiveLiveJobs(options?: {
  categories?: CompanyCategory[];
  experienceLevel?: CandidateExperienceLevel;
  checkedBoards?: string[];
}): Promise<NormalizedLiveJob[]> {
  const selectedCategories = options?.categories && options.categories.length > 0 ? options.categories : null;

  const targetCompanies = ATS_COMPANY_TARGETS.filter((target) => {
    if (selectedCategories && !selectedCategories.includes(target.category)) {
      return false;
    }
    return true;
  });

  const checkedBoards = options?.checkedBoards ?? [];
  const rawJobs: RawLiveJob[] = [];

  // 1. Parallel Batch ATS Fetching (concurrency limit 6)
  const batchSize = 6;
  for (let i = 0; i < targetCompanies.length; i += batchSize) {
    const chunk = targetCompanies.slice(i, i + batchSize);
    const results = await Promise.allSettled(
      chunk.map((c) => {
        if (c.atsProvider === "GREENHOUSE") {
          return fetchGreenhouseJobs(c.atsSlug, c.name, c.category, checkedBoards);
        }
        if (c.atsProvider === "LEVER") {
          return fetchLeverJobs(c.atsSlug, c.name, c.category, checkedBoards);
        }
        return fetchAshbyJobs(c.atsSlug, c.name, c.category, checkedBoards);
      })
    );

    for (const res of results) {
      if (res.status === "fulfilled" && Array.isArray(res.value)) {
        rawJobs.push(...res.value);
      }
    }
  }

  // 2. Fetch from Free Open-Web Aggregators (Himalayas, Jobicy, RemoteOK, Remotive, Arbeitnow)
  const aggregatorResults = await Promise.allSettled([
    fetchHimalayasJobs(),
    fetchJobicyJobs(),
    fetchRemoteOkJobs(),
    fetchRemotiveJobs(),
    fetchArbeitnowJobs(),
  ]);

  for (const res of aggregatorResults) {
    if (res.status === "fulfilled" && Array.isArray(res.value)) {
      rawJobs.push(...res.value);
    }
  }

  if (!rawJobs.length && !checkedBoards.length) throw new Error("Job feeds unavailable or empty. Try again later.");

  // 4. Filter, Classify and Normalize
  const normalizedMap = new Map<string, NormalizedLiveJob>();

  for (const job of rawJobs) {
    // Engineering / Tech Role Filter
    if (!isEngineeringRole(job.title)) {
      continue;
    }

    // Company profile metadata
    const targetMeta = ATS_COMPANY_TARGETS.find(
      (c) => c.name.toLowerCase() === job.companyName.toLowerCase()
    );
    const companyCategory = (job.category as CompanyCategory) || targetMeta?.category || "STARTUP";
    
    if (!eligiblePosting(job)) continue;
    const hrEmail = targetMeta && job.companySlug === targetMeta.atsSlug
      ? publishedApplicationEmail(job.jobDescription, targetMeta.websiteUrl)
      : "";

    // India Eligibility Classification
    const locInfo = classifyJobLocation(job.location, job.title);
    if (!locInfo.isIndiaEligible) {
      continue;
    }

    const expLevel = inferExperienceLevelFromTitle(job.title);

    const priorityScore = scoreLiveJobPriority({
      isIndiaBased: locInfo.isIndiaBased,
      offersRemoteIndia: locInfo.offersRemoteIndia,
      offersRelocation: locInfo.offersRelocation,
      postedAt: job.postedAt,
    });

    const key = job.externalId;
    if (!normalizedMap.has(key)) {
      normalizedMap.set(key, {
        externalJobId: job.externalId,
        title: job.title,
        jobUrl: job.url,
        jobLocation: locInfo.cleanLocation,
        jobDescription: job.jobDescription || null,
        companyName: job.companyName,
        companyCategory,
        hrEmail,
        atsProvider: job.atsProvider,
        postedAt: job.postedAt || null,
        experienceLevel: expLevel,
        isIndiaBased: locInfo.isIndiaBased,
        offersRemoteIndia: locInfo.offersRemoteIndia,
        offersRelocation: locInfo.offersRelocation,
        isIndiaEligible: true,
        priorityScore,
      });
    }
  }

  const results = Array.from(normalizedMap.values());

  // 5. Sort by India-First Priority Ranking (India Hub > Remote India > Relocation > Recency)
  results.sort((a, b) => compareLiveJobsPriority(a, b));

  return results;
}

/** Re-read the named employer board before attaching a resume or sending a follow-up. */
export async function confirmsApplicationRecipient(company: string, id: string | null, url: string | null, email: string) {
  const target = ATS_COMPANY_TARGETS.find(item => item.name === company);
  if (!id || !url || !email || !target) return false;
  const read = { GREENHOUSE: fetchGreenhouseJobs, LEVER: fetchLeverJobs, ASHBY: fetchAshbyJobs }[target.atsProvider];
  const rows = await read(target.atsSlug, target.name, target.category);
  return rows.some(job => job.externalId === id && job.url === url && eligiblePosting(job)
    && publishedApplicationEmail(job.jobDescription, target.websiteUrl) === email);
}
