export interface MailCommandCenterCategoryV1 {
  categoryId: string;
  label: string;
  description: string;
  aliases: readonly string[];
}

/**
 * Small local category vocabulary for the personal Mail command center.
 *
 * The local model may select one of these IDs, but it cannot create new
 * categories. Keep this list descriptive rather than loading raw project files
 * or workspace history into the Mail prompt.
 */
export const MAIL_COMMAND_CENTER_CATEGORIES = [
  {
    categoryId: "job_search",
    label: "Job search",
    description: "Applications, recruiters, interviews, assessments, offers, and hiring updates.",
    aliases: ["recruitment", "career", "interview", "application"],
  },
  {
    categoryId: "atelier_ardor",
    label: "Atelier Ardor",
    description: "Private dining leads, bookings, menus, marketing, receipts, and creative production for Atelier Ardor.",
    aliases: ["ardor", "private dining", "chef", "booking"],
  },
  {
    categoryId: "adaptive_surface",
    label: "Adaptive Surface",
    description: "Adaptive Surface, Seemless, local agents, product work, testing, and model tooling.",
    aliases: ["seemless", "adaptive surface", "agent tooling", "local model"],
  },
  {
    categoryId: "samas",
    label: "Samas",
    description: "Samas renovation, supplier, material, website, claims, and partner work.",
    aliases: ["samas", "renovation", "supplier", "materials"],
  },
  {
    categoryId: "luma_home",
    label: "Luma Home",
    description: "Luma Home, smart-home services, customer planning, devices, and website work.",
    aliases: ["luma", "smart home", "home assistant", "matter"],
  },
  {
    categoryId: "i_ray",
    label: "I-Ray",
    description: "I-Ray sales operations, prospects, consultants, outreach, and delivery planning.",
    aliases: ["i-ray", "sales", "apollo", "prospect"],
  },
  {
    categoryId: "other_projects",
    label: "Other projects",
    description: "Barhan, Proofound, ecommerce, media, and other active product or creative work.",
    aliases: ["barhan", "proofound", "ecommerce", "japandi", "project"],
  },
  {
    categoryId: "finance_admin",
    label: "Finance and admin",
    description: "Invoices, payments, insurance, banking, contracts, privacy, receipts, and formal administration.",
    aliases: ["invoice", "payment", "insurance", "bank", "gdpr", "receipt"],
  },
  {
    categoryId: "personal_household",
    label: "Personal and household",
    description: "Housing, travel, household services, personal accounts, and everyday administration.",
    aliases: ["housing", "travel", "rental", "household", "personal"],
  },
  {
    categoryId: "learning_tools",
    label: "Learning and tools",
    description: "Courses, events, newsletters, software tools, professional learning, and optional research.",
    aliases: ["course", "event", "webinar", "newsletter", "tool"],
  },
  {
    categoryId: "other",
    label: "Other",
    description: "Messages that do not have enough grounded evidence for a more specific category.",
    aliases: [],
  },
] as const satisfies readonly MailCommandCenterCategoryV1[];

export const MAIL_COMMAND_CENTER_FALLBACK_CATEGORY_ID = "other";
