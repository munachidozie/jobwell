// Lightweight "similar, not exact" matching helpers. A small, editable
// dictionary lets related terms credit each other (e.g. "react" ~ "frontend",
// "k8s" ~ "kubernetes") without any ML model. Pure and deterministic.
//
// This is deliberately a curated dictionary, not inference — it's transparent
// (you can see exactly why two terms matched) and cheap. True meaning-based
// similarity is deferred to the semantic/embeddings phase.

// Each group is a set of mutually-related terms. Membership is symmetric:
// if the profile has any term in a group, a job mentioning any other term in
// that group counts as a (partial) skill hit.
// Two kinds of groups live here:
//  1. SKILL groups — technologies that credit each other in the skills factor
//     (e.g. "react" ~ "frontend", "k8s" ~ "kubernetes").
//  2. ROLE-FAMILY groups — a job-function family whose DISTINCTIVE title tokens
//     are grouped with the field's anchor word, so typing one field (e.g.
//     "cybersecurity") credits related titles (SOC, pentest, CISO, …). Because
//     role matching compares TOKENS, the significant words of each title go in
//     the group (e.g. "soc", "pentester", "ciso"), not just full phrases.
//
// This is curated, not inference: it covers the common families well
// (especially tech/security/data/ops/product) and degrades to literal matching
// for anything not listed. Transparent and lightweight by design.
const SYNONYM_GROUPS: string[][] = [
  // ---- Skill / technology groups ----
  ["react", "reactjs", "react.js", "frontend", "front-end", "front end", "ui"],
  ["vue", "vuejs", "vue.js", "nuxt"],
  ["angular", "angularjs"],
  ["svelte", "sveltekit"],
  ["javascript", "js", "ecmascript"],
  ["typescript", "ts"],
  ["node", "nodejs", "node.js", "express", "nestjs"],
  ["python", "py", "django", "flask", "fastapi"],
  ["java", "spring", "spring boot", "kotlin"],
  ["c#", "csharp", ".net", "dotnet", "asp.net"],
  ["go", "golang"],
  ["rust"],
  ["ruby", "rails", "ruby on rails"],
  ["php", "laravel", "symfony"],
  ["c++", "cpp"],
  ["scala"],
  ["elixir", "phoenix"],
  ["sql", "postgres", "postgresql", "mysql", "database", "mariadb"],
  ["nosql", "mongodb", "mongo", "dynamodb", "cassandra"],
  ["redis", "memcached", "caching"],
  ["kubernetes", "k8s", "helm"],
  ["docker", "containers", "containerization", "podman"],
  ["aws", "amazon web services"],
  ["gcp", "google cloud"],
  ["azure", "microsoft azure"],
  ["ci/cd", "cicd", "continuous integration", "continuous delivery", "jenkins", "github actions"],
  ["terraform", "infrastructure as code", "iac", "pulumi", "ansible"],
  ["kafka", "rabbitmq", "message queue", "event streaming"],
  ["spark", "hadoop", "databricks", "big data"],
  ["graphql", "apollo"],
  ["rest", "restful", "api"],
  ["figma", "sketch", "adobe xd"],

  // ---- Role-family groups (field anchor + distinctive title tokens) ----

  // Software engineering (generalist)
  [
    "software", "engineer", "developer", "programmer", "swe", "sde",
    "software engineer", "software developer", "application developer",
    "applications engineer",
  ],
  // Frontend engineering
  [
    "frontend engineer", "front-end engineer", "frontend developer",
    "ui engineer", "ui developer", "web developer", "javascript engineer",
  ],
  // Backend engineering
  [
    "backend", "back-end", "backend engineer", "back-end engineer",
    "backend developer", "server-side", "api engineer",
  ],
  // Full-stack
  ["fullstack", "full-stack", "full stack", "full-stack engineer", "full stack developer"],
  // Mobile
  [
    "mobile", "ios", "android", "react native", "flutter", "mobile engineer",
    "mobile developer", "ios developer", "android developer", "swift",
  ],
  // DevOps / SRE / Platform / Infra
  [
    "devops", "sre", "site reliability", "site reliability engineer",
    "platform engineer", "platform", "infrastructure", "infrastructure engineer",
    "systems engineer", "cloud engineer", "release engineer", "build engineer",
    "deployment",
  ],
  // Cloud (overlaps with devops but distinct enough to anchor cloud titles)
  [
    "cloud", "cloud engineer", "cloud architect", "solutions architect",
    "cloud security", "aws engineer", "azure engineer",
  ],
  // Cybersecurity — the big family you asked about
  [
    "security", "cybersecurity", "cyber security", "infosec", "appsec",
    "information security", "security engineer", "security analyst",
    "soc", "soc analyst", "security operations",
    "pentest", "pentester", "penetration", "penetration tester", "pen tester",
    "red team", "blue team", "purple team", "offensive security",
    "incident response", "incident responder", "threat", "threat hunter",
    "threat intelligence", "vulnerability", "vulnerability management",
    "grc", "governance risk compliance", "compliance analyst",
    "ciso", "security architect", "cloud security", "network security",
    "application security", "devsecops", "siem", "forensics", "malware",
    "identity", "iam",
  ],
  // Network engineering
  [
    "network", "network engineer", "network administrator", "networking",
    "noc", "noc engineer", "cisco", "ccna",
  ],
  // Systems administration / IT support
  [
    "sysadmin", "system administrator", "systems administrator",
    "it support", "help desk", "helpdesk", "desktop support",
    "it technician", "it specialist", "support engineer", "technical support",
    "it administrator",
  ],
  // Data science / ML / AI
  [
    "data scientist", "data science", "machine learning", "ml", "ml engineer",
    "machine learning engineer", "ai", "artificial intelligence", "ai engineer",
    "deep learning", "nlp", "computer vision", "mlops", "research scientist",
    "applied scientist",
  ],
  // Data engineering
  [
    "data engineer", "data engineering", "etl", "elt", "data pipeline",
    "analytics engineer", "data platform", "data warehouse", "data infrastructure",
  ],
  // Data / business analysis
  [
    "data analyst", "data analysis", "business analyst", "business intelligence",
    "bi", "bi analyst", "analytics", "reporting analyst", "insights analyst",
    "quantitative analyst",
  ],
  // Database administration
  ["dba", "database administrator", "database engineer"],
  // QA / test
  [
    "qa", "quality assurance", "test engineer", "sdet", "automation testing",
    "qa engineer", "test automation", "quality engineer", "qa analyst",
    "manual tester",
  ],
  // Product management
  [
    "product manager", "pm", "product owner", "product management",
    "technical product manager", "tpm", "group product manager",
    "associate product manager", "apm",
  ],
  // Project / program / delivery management
  [
    "project manager", "program manager", "delivery manager", "scrum master",
    "agile coach", "project management", "program management", "pmo",
  ],
  // Design (product / UX / UI)
  [
    "designer", "ux", "ui", "ui/ux", "ux/ui", "product designer",
    "ux designer", "ui designer", "user experience", "interaction designer",
    "visual designer", "ux researcher", "design", "graphic designer",
  ],
  // Engineering management / leadership
  [
    "engineering manager", "em", "tech lead", "technical lead", "team lead",
    "lead engineer", "staff engineer", "principal engineer", "director of engineering",
    "vp engineering", "head of engineering", "cto",
  ],
  // Developer relations / advocacy
  [
    "developer relations", "devrel", "developer advocate", "developer advocacy",
    "technical evangelist", "community engineer",
  ],
  // Technical writing
  [
    "technical writer", "technical writing", "documentation", "docs engineer",
    "content designer",
  ],
  // Solutions / sales / customer-facing engineering
  [
    "solutions architect", "solutions engineer", "sales engineer",
    "forward deployed", "forward deployed engineer", "field engineer",
    "implementation engineer", "customer engineer",
  ],
  // Technical account / customer success
  [
    "technical account manager", "tam", "customer success", "csm",
    "customer success manager", "account manager",
  ],
  // Blockchain / web3
  [
    "blockchain", "web3", "smart contract", "solidity", "blockchain engineer",
    "blockchain developer", "crypto", "defi",
  ],
  // Embedded / firmware / hardware
  [
    "embedded", "firmware", "embedded engineer", "firmware engineer",
    "hardware engineer", "fpga", "rtos",
  ],
  // Game development
  ["game developer", "game engineer", "gameplay", "unity", "unreal", "game dev"],
];

// Build a term -> group-indices lookup once. A term may belong to MORE THAN ONE
// group (e.g. "cloud security" is in both the cloud and cybersecurity families,
// "ui" in both frontend and design) — so we track every group it appears in and
// union their terms when resolving related terms.
const TERM_TO_GROUPS = new Map<string, number[]>();
SYNONYM_GROUPS.forEach((group, i) => {
  for (const term of group) {
    const list = TERM_TO_GROUPS.get(term);
    if (list) list.push(i);
    else TERM_TO_GROUPS.set(term, [i]);
  }
});

// Returns the set of terms related to `term` (including itself), lowercased.
// Unions across every group the term belongs to, so cross-family anchors work.
export function relatedTerms(term: string): string[] {
  const t = term.toLowerCase().trim();
  const groups = TERM_TO_GROUPS.get(t);
  if (!groups) return [t];
  const out = new Set<string>();
  for (const gi of groups) for (const term of SYNONYM_GROUPS[gi]) out.add(term);
  return [...out];
}

// True if `haystack` contains the term OR any of its related terms. Whole-ish
// word matching avoids "java" matching "javascript": we check word boundaries
// for short alphanumeric terms, and plain inclusion for multi-word phrases.
export function mentionsRelated(haystack: string, term: string): boolean {
  const hay = haystack.toLowerCase();
  for (const related of relatedTerms(term)) {
    if (containsTerm(hay, related)) return true;
  }
  return false;
}

// Word-boundary-aware containment. Phrases (with spaces/punctuation) use plain
// includes; single tokens use a boundary check so "java" != "javascript".
export function containsTerm(haystack: string, term: string): boolean {
  if (!term) return false;
  if (/[\s/.]/.test(term)) {
    // multi-word or punctuated term (e.g. "spring boot", "c#", ".net")
    return haystack.includes(term);
  }
  const re = new RegExp(`(?:^|[^a-z0-9+#])${escapeRegex(term)}(?:$|[^a-z0-9+#])`, "i");
  return re.test(haystack);
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Join a multi-role job function into a single readable string for the few
// consumers that want one (AI prompts, truth-gate source text, contact-role
// overlap). Blank entries are dropped.
export function formatRoles(roles: string[]): string {
  return roles.map((r) => r.trim()).filter(Boolean).join(", ");
}

// Suggested job functions for the profile picker. These are human-friendly
// labels for the role families above, so clicking one leverages the expanded
// matching. Users can also type anything not listed. Ordered roughly by how
// common they are for this app's audience (tech / security / remote).
export const SUGGESTED_JOB_FUNCTIONS: string[] = [
  "Software Engineer",
  "Frontend Engineer",
  "Backend Engineer",
  "Full-stack Engineer",
  "Mobile Engineer",
  "DevOps Engineer",
  "Site Reliability Engineer (SRE)",
  "Platform Engineer",
  "Cloud Engineer",
  "Cloud Architect",
  "Cybersecurity",
  "Security Engineer",
  "SOC Analyst",
  "Penetration Tester",
  "Security Architect",
  "DevSecOps Engineer",
  "CISO",
  "Network Engineer",
  "Systems Administrator",
  "IT Support Specialist",
  "Help Desk Technician",
  "Data Scientist",
  "Machine Learning Engineer",
  "Data Engineer",
  "Data Analyst",
  "Business Analyst",
  "Database Administrator",
  "QA Engineer",
  "Product Manager",
  "Project Manager",
  "Scrum Master",
  "UX/UI Designer",
  "Product Designer",
  "Engineering Manager",
  "Tech Lead",
  "Developer Relations",
  "Technical Writer",
  "Solutions Architect",
  "Sales Engineer",
  "Technical Account Manager",
  "Blockchain Engineer",
  "Embedded Engineer",
  "Game Developer",
];

// ---- Role / job-function similarity ----
// Compares the user's stated job function to a posting title with token
// overlap, so "Software Engineer" matches "Senior Software Engineer",
// "Backend Software Engineer", etc., and common abbreviations resolve.

const ROLE_ABBREVIATIONS: Record<string, string> = {
  swe: "software engineer",
  sde: "software engineer",
  pm: "product manager",
  "ml engineer": "machine learning engineer",
  dev: "developer",
  eng: "engineer",
};

// Words that carry no role meaning and shouldn't drive a title match.
const ROLE_STOPWORDS = new Set([
  "senior", "junior", "sr", "jr", "staff", "principal", "lead", "mid",
  "i", "ii", "iii", "iv", "the", "a", "an", "of", "and", "for", "remote",
  "entry", "level", "associate",
]);

function expandAbbreviations(text: string): string {
  let t = text.toLowerCase();
  for (const [abbr, full] of Object.entries(ROLE_ABBREVIATIONS)) {
    const re = new RegExp(`(?:^|\\s)${escapeRegex(abbr)}(?:$|\\s)`, "g");
    t = t.replace(re, ` ${full} `);
  }
  return t;
}

function roleTokens(text: string): string[] {
  return expandAbbreviations(text)
    .replace(/[^a-z0-9+#.\s]/g, " ")
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => w.length > 1 && !ROLE_STOPWORDS.has(w));
}

// 0..1 similarity between a job function and a posting title, by meaningful
// token overlap (how much of the user's function is present in the title).
export function roleSimilarity(jobFunction: string, title: string): number {
  const fnTokens = roleTokens(jobFunction);
  if (fnTokens.length === 0) return 0;
  const titleTokens = new Set(roleTokens(title));
  if (titleTokens.size === 0) return 0;
  let hits = 0;
  for (const tok of fnTokens) {
    if (titleTokens.has(tok)) hits++;
    else if ([...titleTokens].some((tt) => relatedTerms(tok).includes(tt))) {
      hits += 0.5; // related-but-not-exact token
    }
  }
  return Math.min(1, hits / fnTokens.length);
}
