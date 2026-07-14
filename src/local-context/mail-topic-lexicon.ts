export type MailTopicId = "job_search";

export interface ResolvedMailTopic {
  topicId: MailTopicId;
  matchedPhrase: string;
}

const JOB_SEARCH_PHRASES = [
  "job application",
  "job applications",
  "application status",
  "applications",
  "job search",
  "recruiter",
  "recruiters",
  "recruiting",
  "interview",
  "interviews",
  "hiring process",
  "candidate process",
  "assessment",
  "assessments",
  "coding test",
  "case interview",
  "ansökan",
  "ansökningar",
  "jobbansökan",
  "jobbansökningar",
  "jobbsök",
  "rekryterare",
  "rekrytering",
  "intervju",
  "intervjuer",
] as const;

export function resolveMailTopic(value: string): ResolvedMailTopic | null {
  const normalized = value
    .toLocaleLowerCase("en")
    .replace(/[?.!,;:]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const matchedPhrase = JOB_SEARCH_PHRASES.find((phrase) => (
    ` ${normalized} `.includes(` ${phrase} `)
  ));

  return matchedPhrase
    ? { topicId: "job_search", matchedPhrase }
    : null;
}
