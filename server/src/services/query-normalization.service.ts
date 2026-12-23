/**
 * Lightweight, zero-cost query normalization, technology alias resolution,
 * and natural-language domain/skill extraction for HireFlow search & matching.
 */

export interface NormalizedQueryResult {
  originalQuery: string;
  normalizedQuery: string;
  wasNormalized: boolean;
  corrections: Array<{ from: string; to: string }>;
}

export interface DomainConceptDefinition {
  id: string;
  label: string;
  triggers: RegExp[];
  canonicalSkills: string[];
  evidenceKeywords: string[];
}

export interface ExtractedQueryRequirements {
  concepts: DomainConceptDefinition[];
  explicitSkills: string[];
  hasExtractableRequirements: boolean;
}

/**
 * Maps lowercase skill strings and common variants/aliases to one canonical key.
 */
const SKILL_ALIAS_MAP: Record<string, string> = {
  // Backend & runtimes
  'node.js': 'node.js',
  nodejs: 'node.js',
  'node js': 'node.js',
  node: 'node.js',
  express: 'express',
  expressjs: 'express',
  'express.js': 'express',
  nestjs: 'nestjs',
  'nest.js': 'nestjs',
  fastify: 'fastify',
  django: 'django',
  flask: 'flask',
  fastapi: 'fastapi',
  spring: 'spring boot',
  'spring boot': 'spring boot',
  springboot: 'spring boot',
  rails: 'ruby on rails',
  'ruby on rails': 'ruby on rails',
  laravel: 'laravel',
  php: 'php',
  java: 'java',
  python: 'python',
  python3: 'python',
  py: 'python',
  go: 'go',
  golang: 'go',
  rust: 'rust',
  'c#': 'c#',
  csharp: 'c#',
  '.net': '.net',
  dotnet: '.net',
  'asp.net': '.net',
  'c++': 'c++',
  cpp: 'c++',
  graphql: 'graphql',
  gql: 'graphql',
  rest: 'rest',
  restful: 'rest',
  'rest api': 'rest',
  'rest apis': 'rest',
  microservices: 'microservices',
  prisma: 'prisma',
  drizzle: 'drizzle',
  'drizzle orm': 'drizzle',

  // Frontend & languages
  react: 'react',
  reactjs: 'react',
  'react.js': 'react',
  'react js': 'react',
  'next.js': 'next.js',
  nextjs: 'next.js',
  'next js': 'next.js',
  vue: 'vue',
  vuejs: 'vue',
  'vue.js': 'vue',
  angular: 'angular',
  angularjs: 'angular',
  svelte: 'svelte',
  sveltejs: 'svelte',
  javascript: 'javascript',
  js: 'javascript',
  ecmascript: 'javascript',
  typescript: 'typescript',
  ts: 'typescript',
  html: 'html',
  html5: 'html',
  css: 'css',
  css3: 'css',
  'tailwind css': 'tailwind css',
  tailwindcss: 'tailwind css',
  tailwind: 'tailwind css',
  redux: 'redux',
  vite: 'vite',
  webpack: 'webpack',
  sass: 'sass',
  scss: 'sass',

  // Databases
  postgresql: 'postgresql',
  postgres: 'postgresql',
  psql: 'postgresql',
  mysql: 'mysql',
  mongodb: 'mongodb',
  mongo: 'mongodb',
  redis: 'redis',
  sql: 'sql',
  sqlite: 'sqlite',
  dynamodb: 'dynamodb',
  elasticsearch: 'elasticsearch',
  cassandra: 'cassandra',
  oracle: 'oracle',

  // DevOps & Cloud
  docker: 'docker',
  kubernetes: 'kubernetes',
  k8s: 'kubernetes',
  terraform: 'terraform',
  ansible: 'ansible',
  'ci/cd': 'ci/cd',
  cicd: 'ci/cd',
  jenkins: 'jenkins',
  'github actions': 'github actions',
  'gitlab ci': 'gitlab ci',
  linux: 'linux',
  nginx: 'nginx',
  helm: 'helm',
  prometheus: 'prometheus',
  grafana: 'grafana',
  aws: 'aws',
  'amazon web services': 'aws',
  gcp: 'gcp',
  'google cloud': 'gcp',
  'google cloud platform': 'gcp',
  azure: 'azure',
  'microsoft azure': 'azure',
  cloudflare: 'cloudflare',
  vercel: 'vercel',
  serverless: 'serverless',

  // Mobile
  'react native': 'react native',
  flutter: 'flutter',
  swift: 'swift',
  kotlin: 'kotlin',
  ios: 'ios',
  android: 'android',
  dart: 'dart',
  expo: 'expo',

  // Data / AI & CS fundamentals
  pytorch: 'pytorch',
  tensorflow: 'tensorflow',
  'scikit-learn': 'scikit-learn',
  sklearn: 'scikit-learn',
  pandas: 'pandas',
  numpy: 'numpy',
  spark: 'spark',
  langchain: 'langchain',
  r: 'r',
  dsa: 'dsa',
  'data structures': 'dsa',
  algorithms: 'algorithms',
  'competitive programming': 'competitive programming',
  'system design': 'system design',
  nosql: 'nosql',
  probability: 'probability',
  statistics: 'statistics',
  'stochastic calculus': 'stochastic calculus',
  'linear algebra': 'linear algebra',
  optimization: 'optimization',
  'game theory': 'game theory',
  'machine learning': 'machine learning',
  'deep learning': 'deep learning',
  nlp: 'nlp',
  'data analysis': 'data analysis',
};

const CANONICAL_TO_VARIANTS = new Map<string, string[]>();
for (const [alias, canonical] of Object.entries(SKILL_ALIAS_MAP)) {
  const list = CANONICAL_TO_VARIANTS.get(canonical) ?? [];
  if (!list.includes(alias)) list.push(alias);
  CANONICAL_TO_VARIANTS.set(canonical, list);
}

/**
 * Normalizes a skill string into its canonical technology identifier when known.
 */
export function normalizeSkillCanonical(skill: string): string {
  const cleaned = skill.trim().toLowerCase().replace(/\s+/g, ' ');
  return SKILL_ALIAS_MAP[cleaned] ?? cleaned;
}

/**
 * Returns known exact lowercase aliases for SQL filtering when a structured skill filter is provided.
 */
export function getSkillFilterVariants(skill: string): string[] {
  const cleaned = skill.trim().toLowerCase().replace(/\s+/g, ' ');
  const canonical = normalizeSkillCanonical(skill);
  const variants = CANONICAL_TO_VARIANTS.get(canonical) ?? [cleaned];
  return Array.from(new Set([cleaned, canonical, ...variants]));
}

/**
 * Extensible mapping from high-level engineering domain concepts to actual skills and profile evidence.
 */
export const DOMAIN_CONCEPT_MAP: DomainConceptDefinition[] = [
  {
    id: 'backend',
    label: 'Backend',
    triggers: [
      /\bbackend\b/i,
      /\bback[- ]end\b/i,
      /\bserver[- ]side\b/i,
      /\bapis?\b/i,
    ],
    canonicalSkills: [
      'node.js',
      'express',
      'nestjs',
      'fastify',
      'django',
      'flask',
      'fastapi',
      'spring boot',
      'go',
      'rust',
      'java',
      'python',
      'c#',
      '.net',
      'ruby on rails',
      'php',
      'laravel',
      'postgresql',
      'mysql',
      'mongodb',
      'redis',
      'graphql',
      'rest',
      'microservices',
      'prisma',
      'drizzle',
    ],
    evidenceKeywords: ['backend', 'back-end', 'server-side', 'rest api', 'restful', 'microservices'],
  },
  {
    id: 'frontend',
    label: 'Frontend',
    triggers: [
      /\bfrontend\b/i,
      /\bfront[- ]end\b/i,
      /\bclient[- ]side\b/i,
      // Do not let "UI" hijack UI/UX or visual product design queries into coding-only frontend gates
      /\bui\b(?!\s*[/&-]?\s*ux\b|\s+design|\s+research)/i,
    ],
    canonicalSkills: [
      'react',
      'next.js',
      'vue',
      'angular',
      'svelte',
      'javascript',
      'typescript',
      'html',
      'css',
      'tailwind css',
      'redux',
      'vite',
      'webpack',
      'sass',
    ],
    evidenceKeywords: ['frontend', 'front-end', 'user interface', 'ui components', 'responsive ui'],
  },
  {
    id: 'database',
    label: 'Database',
    triggers: [/\bdatabases?\b/i, /\bdbms\b/i, /\bdata\s+modeling\b/i],
    canonicalSkills: [
      'postgresql',
      'mysql',
      'mongodb',
      'redis',
      'sql',
      'sqlite',
      'dynamodb',
      'elasticsearch',
      'cassandra',
      'oracle',
      'prisma',
      'drizzle',
    ],
    evidenceKeywords: ['database', 'relational schema', 'sql queries', 'query optimization'],
  },
  {
    id: 'devops',
    label: 'DevOps',
    triggers: [/\bdevops\b/i, /\bsre\b/i, /\binfrastructure\b/i, /\bci\/?cd\b/i],
    canonicalSkills: [
      'docker',
      'kubernetes',
      'terraform',
      'ansible',
      'ci/cd',
      'jenkins',
      'github actions',
      'gitlab ci',
      'linux',
      'nginx',
      'helm',
      'prometheus',
      'grafana',
    ],
    evidenceKeywords: ['devops', 'ci/cd', 'containerization', 'orchestration', 'site reliability'],
  },
  {
    id: 'cloud',
    label: 'Cloud',
    triggers: [/\bcloud\b/i],
    canonicalSkills: [
      'aws',
      'gcp',
      'azure',
      'cloudflare',
      'vercel',
      'serverless',
      'docker',
      'kubernetes',
      'terraform',
    ],
    evidenceKeywords: ['cloud', 'aws', 'gcp', 'azure', 'serverless'],
  },
  {
    id: 'mobile',
    label: 'Mobile',
    triggers: [/\bmobile\b/i, /\bios\b/i, /\bandroid\b/i],
    canonicalSkills: ['react native', 'flutter', 'swift', 'kotlin', 'ios', 'android', 'dart', 'expo'],
    evidenceKeywords: ['mobile app', 'ios app', 'android app', 'cross-platform'],
  },
  {
    id: 'software_engineering',
    label: 'Software Engineering',
    triggers: [
      /\bsoftware\s+engineering\b/i,
      /\bsoftware\s+engineers?\b/i,
      /\bsoftware\s+developers?\b/i,
      /\bsoftware\s+development\b/i,
      /\bswe\b/i,
      /\bsde\b/i,
      /\bapplication\s+develop(?:er|ment)\b/i,
      /\bcoding\s+(?:jobs?|roles?)\b/i,
    ],
    canonicalSkills: [
      'javascript',
      'typescript',
      'python',
      'java',
      'c++',
      'c#',
      '.net',
      'go',
      'rust',
      'php',
      'laravel',
      'ruby on rails',
      'react',
      'next.js',
      'vue',
      'angular',
      'svelte',
      'node.js',
      'express',
      'nestjs',
      'fastify',
      'django',
      'flask',
      'fastapi',
      'spring boot',
      'html',
      'css',
      'tailwind css',
      'redux',
      'sql',
      'nosql',
      'postgresql',
      'mysql',
      'mongodb',
      'redis',
      'graphql',
      'rest',
      'microservices',
      'docker',
      'kubernetes',
      'terraform',
      'ci/cd',
      'linux',
      'react native',
      'flutter',
      'swift',
      'kotlin',
      'dsa',
      'algorithms',
      'competitive programming',
      'system design',
      'prisma',
      'drizzle',
    ],
    evidenceKeywords: [
      'software engineer',
      'software developer',
      'software development',
      'full stack',
      'full-stack',
      'client-side',
      'back-end systems',
      'backend systems',
      'distributed systems',
      'data pipelines',
      'trading infrastructure',
      'web applications',
      'rest api',
      'restful api',
      'microservices',
      'algorithms',
      'data structures',
    ],
  },
  {
    id: 'data_science',
    label: 'Data Science',
    triggers: [
      /\bdata\s+science\b/i,
      /\bdata\s+scientists?\b/i,
      /\bmachine\s+learning\b/i,
      /\bdeep\s+learning\b/i,
      /\bml\s+engineers?\b/i,
      /\bai\s+engineers?\b/i,
      /\bstatistical\s+modeling\b/i,
    ],
    canonicalSkills: [
      'python',
      'r',
      'sql',
      'pytorch',
      'tensorflow',
      'scikit-learn',
      'pandas',
      'numpy',
      'spark',
      'langchain',
      'machine learning',
      'deep learning',
      'nlp',
      'data analysis',
      'probability',
      'statistics',
      'stochastic calculus',
      'linear algebra',
      'optimization',
    ],
    evidenceKeywords: [
      'data science',
      'data scientist',
      'statistical models',
      'machine learning',
      'deep learning',
      'predictive models',
      'neural network',
      'data analysis',
      'natural language processing',
    ],
  },
];

const FULLSTACK_TRIGGER = /\bfull[- ]?stack\b/i;

/**
 * High-confidence spelling corrections for common recruitment & tech search typos.
 */
const TYPO_DICTIONARY: Record<string, string> = {
  enginnering: 'engineering',
  enginering: 'engineering',
  engineerring: 'engineering',
  engeneering: 'engineering',
  enginner: 'engineer',
  enginer: 'engineer',
  engeneer: 'engineer',
  backand: 'backend',
  bakend: 'backend',
  backned: 'backend',
  frontand: 'frontend',
  frontned: 'frontend',
  frntend: 'frontend',
  quantitive: 'quantitative',
  quantative: 'quantitative',
  quantatative: 'quantitative',
  fulstack: 'fullstack',
  fullstak: 'fullstack',
  devloper: 'developer',
  developper: 'developer',
  develper: 'developer',
  databse: 'database',
  databas: 'database',
  microservces: 'microservices',
  postgress: 'postgres',
  postgreql: 'postgresql',
  postgre: 'postgresql',
  typescipt: 'typescript',
  typscript: 'typescript',
  typesript: 'typescript',
  javascipt: 'javascript',
  javscript: 'javascript',
  javascrpt: 'javascript',
  kubernets: 'kubernetes',
  kuberntes: 'kubernetes',
  kuberneties: 'kubernetes',
  nodjs: 'nodejs',
  raect: 'react',
  pytohn: 'python',
  pyhton: 'python',
  dokcer: 'docker',
  docer: 'docker',
  exress: 'express',
  mongdb: 'mongodb',
};

/**
 * Controlled vocabulary for conservative edit-distance fallback on misspelled lowercase domain/tech terms.
 */
const FUZZY_VOCABULARY: string[] = [
  'backend',
  'frontend',
  'fullstack',
  'database',
  'databases',
  'devops',
  'infrastructure',
  'engineer',
  'engineering',
  'developer',
  'quantitative',
  'trading',
  'algorithmic',
  'microservices',
  'distributed',
  'architecture',
  'typescript',
  'javascript',
  'postgresql',
  'postgres',
  'mongodb',
  'kubernetes',
  'terraform',
  'graphql',
  'express',
  'python',
  'docker',
  'flutter',
  'kotlin',
  'angular',
  'svelte',
  'tailwind',
  'nextjs',
  'nestjs',
  'nodejs',
  'reactjs',
  'fastapi',
  'django',
  'mobile',
  'android',
  'serverless',
  'pytorch',
  'tensorflow',
];

const KNOWN_VALID_TERMS = new Set<string>([
  ...FUZZY_VOCABULARY,
  ...Object.keys(SKILL_ALIAS_MAP),
  'who',
  'also',
  'knows',
  'with',
  'senior',
  'junior',
  'staff',
  'principal',
  'manager',
  'lead',
  'analyst',
  'researcher',
  'remote',
  'hybrid',
  'onsite',
  'system',
  'systems',
  'cloud',
  'native',
  'spring',
  'market',
  'making',
  'software',
  'hardware',
  'product',
  'design',
  'testing',
  'security',
  'platform',
  'services',
  'service',
  'experience',
  'experienced',
  'looking',
  'someone',
  'candidate',
  'startup',
  'company',
  'companies',
  'jobs',
  'role',
  'roles',
  'work',
  'working',
  'team',
  'teams',
]);

/**
 * Optimal string alignment / Damerau-Levenshtein distance (treats adjacent transpositions as cost 1).
 */
function damerauLevenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));

  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;

  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let val = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        val = Math.min(val, dp[i - 2][j - 2] + 1);
      }
      dp[i][j] = val;
    }
  }
  return dp[m][n];
}

function matchCasing(original: string, corrected: string): string {
  if (original === original.toUpperCase()) return corrected.toUpperCase();
  if (original[0] === original[0].toUpperCase()) {
    return corrected[0].toUpperCase() + corrected.slice(1);
  }
  return corrected;
}

function resolveConservativeFuzzyTerm(originalToken: string, lowerToken: string): string | null {
  // Never alter capitalized proper nouns/company names or tokens containing digits via fuzzy matching
  if (/[A-Z0-9]/.test(originalToken)) return null;
  if (lowerToken.length < 6) return null;
  if (KNOWN_VALID_TERMS.has(lowerToken)) return null;

  const maxDist = lowerToken.length >= 8 ? 2 : 1;
  let bestWord: string | null = null;
  let bestDist = Number.POSITIVE_INFINITY;
  let tieCount = 0;

  for (const candidate of FUZZY_VOCABULARY) {
    // Require matching initial character and close length to prevent false positives on unfamiliar words
    if (candidate[0] !== lowerToken[0]) continue;
    if (Math.abs(candidate.length - lowerToken.length) > maxDist) continue;

    const dist = damerauLevenshtein(lowerToken, candidate);
    if (dist <= maxDist) {
      if (dist < bestDist) {
        bestDist = dist;
        bestWord = candidate;
        tieCount = 1;
      } else if (dist === bestDist) {
        tieCount++;
      }
    }
  }

  // Only correct when there is a single unambiguous high-confidence winner
  if (bestWord && tieCount === 1) {
    return bestWord;
  }
  return null;
}

/**
 * Normalizes a free-text search query for embedding generation and skill/keyword matching
 * while preserving the original query string untouched for display.
 */
export function normalizeSearchQuery(rawQuery: string): NormalizedQueryResult {
  const originalQuery = rawQuery.trim();
  if (!originalQuery) {
    return {
      originalQuery,
      normalizedQuery: '',
      wasNormalized: false,
      corrections: [],
    };
  }

  const corrections: Array<{ from: string; to: string }> = [];
  const normalizedQuery = originalQuery.replace(/[A-Za-z][A-Za-z0-9]*/g, (token) => {
    const lower = token.toLowerCase();

    const dictHit = TYPO_DICTIONARY[lower];
    if (dictHit) {
      if (dictHit !== lower) {
        corrections.push({ from: token, to: dictHit });
      }
      return matchCasing(token, dictHit);
    }

    const fuzzyHit = resolveConservativeFuzzyTerm(token, lower);
    if (fuzzyHit && fuzzyHit !== lower) {
      corrections.push({ from: token, to: fuzzyHit });
      return matchCasing(token, fuzzyHit);
    }

    return token;
  });

  return {
    originalQuery,
    normalizedQuery,
    wasNormalized: corrections.length > 0,
    corrections,
  };
}

/**
 * Filler words ignored as standalone technical skills during NL query analysis.
 */
export const QUERY_PROSE_STOP_WORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'that',
  'this',
  'from',
  'are',
  'was',
  'were',
  'will',
  'have',
  'has',
  'had',
  'you',
  'your',
  'our',
  'into',
  'about',
  'role',
  'roles',
  'work',
  'working',
  'team',
  'teams',
  'years',
  'year',
  'yrs',
  'who',
  'whom',
  'whose',
  'which',
  'what',
  'also',
  'too',
  'well',
  'knows',
  'know',
  'knowing',
  'known',
  'without',
  'looking',
  'look',
  'seeking',
  'need',
  'needs',
  'needed',
  'want',
  'wants',
  'wanted',
  'find',
  'finding',
  'someone',
  'candidate',
  'candidates',
  'person',
  'people',
  'engineer',
  'engineers',
  'engineering',
  'developer',
  'developers',
  'developing',
  'development',
  'programmer',
  'coder',
  'software',
  'architect',
  'specialist',
  'analyst',
  'lead',
  'senior',
  'junior',
  'mid',
  'staff',
  'principal',
  'associate',
  'intern',
  'full',
  'stack',
  'fullstack',
  'strong',
  'good',
  'great',
  'experienced',
  'experience',
  'skilled',
  'skills',
  'skill',
  'proficient',
  'proficiency',
  'familiar',
  'understanding',
  'knowledge',
  'build',
  'building',
  'built',
  'using',
  'used',
  'uses',
  'able',
  'can',
  'job',
  'jobs',
  'position',
  'opening',
  'hire',
  'hiring',
  'company',
  'companies',
  'based',
  'plus',
  'bonus',
  'preferred',
  'required',
  'must',
]);

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Extracts high-level engineering domain concepts and explicit technologies from a normalized
 * natural-language query without treating ordinary prose words as technical skills.
 */
export function extractQueryRequirements(normalizedQuery: string): ExtractedQueryRequirements {
  const concepts: DomainConceptDefinition[] = [];
  const addedConceptIds = new Set<string>();

  const addConcept = (concept: DomainConceptDefinition | undefined) => {
    if (!concept || addedConceptIds.has(concept.id)) return;
    addedConceptIds.add(concept.id);
    concepts.push(concept);
  };

  if (FULLSTACK_TRIGGER.test(normalizedQuery)) {
    addConcept(DOMAIN_CONCEPT_MAP.find((c) => c.id === 'backend'));
    addConcept(DOMAIN_CONCEPT_MAP.find((c) => c.id === 'frontend'));
  }

  for (const concept of DOMAIN_CONCEPT_MAP) {
    if (concept.triggers.some((rx) => rx.test(normalizedQuery))) {
      addConcept(concept);
    }
  }

  const explicitSkills: string[] = [];
  const seenSkills = new Set<string>();

  // Match explicit known technologies/aliases (longest first so "react native" beats "react")
  const sortedAliases = Object.keys(SKILL_ALIAS_MAP).sort((a, b) => b.length - a.length);
  for (const alias of sortedAliases) {
    // Avoid treating lowercase English verb "go" or short generic "ai" as accidental prose hits
    if (alias === 'go') {
      const hasExplicitGo = /\bGo\b/.test(normalizedQuery) || /\bgolang\b/i.test(normalizedQuery);
      if (!hasExplicitGo) continue;
    }
    if (alias === 'node' || alias === 'rest') {
      // Avoid matching ordinary prose "node" or "the rest of..." unless capitalized or tech context
      const exactTech = new RegExp(`\\b${escapeRegExp(alias)}(?:\\.js|js|ful|\\s+api)\\b`, 'i');
      if (alias === 'node' && !/\bNode(?:\.js|js)?\b/.test(normalizedQuery)) continue;
      if (alias === 'rest' && !/\bREST\b/.test(normalizedQuery) && !exactTech.test(normalizedQuery)) {
        continue;
      }
    }

    const pattern = /^[a-z0-9 ]+$/.test(alias)
      ? new RegExp(`\\b${escapeRegExp(alias)}\\b`, 'i')
      : new RegExp(`(?:^|\\s|[/(,])${escapeRegExp(alias)}(?=$|\\s|[)/,.])`, 'i');

    if (pattern.test(normalizedQuery)) {
      const canonical = SKILL_ALIAS_MAP[alias];
      if (!seenSkills.has(canonical)) {
        seenSkills.add(canonical);
        explicitSkills.push(canonical);
      }
    }
  }

  return {
    concepts,
    explicitSkills,
    hasExtractableRequirements: concepts.length > 0 || explicitSkills.length > 0,
  };
}

export interface ExtractedLocationIntent {
  mandatoryLocation: string | null;
  preferredLocation: string | null;
  queryWithoutLocation: string;
}

const LOCATION_ALIAS_GROUPS: string[][] = [
  ['america', 'usa', 'united states', 'u.s.', 'u.s.a.', 'us'],
  ['uk', 'united kingdom', 'britain', 'great britain'],
  ['bangalore', 'bengaluru'],
  ['mumbai', 'bombay'],
  ['gurgaon', 'gurugram'],
  ['kolkata', 'calcutta'],
  ['chennai', 'madras'],
  ['kochi', 'cochin'],
  ['thiruvananthapuram', 'trivandrum'],
  ['visakhapatnam', 'vizag'],
  ['delhi', 'new delhi', 'delhi ncr'],
  ['mysore', 'mysuru'],
  ['san francisco', 'sf', 'bay area'],
  ['new york', 'nyc'],
  ['remote', 'work from home'],
];

const US_CHILD_LOCATIONS = [
  'new york',
  'nyc',
  'ny',
  'san francisco',
  'sf',
  'bay area',
  'los angeles',
  'seattle',
  'austin',
  'boston',
  'chicago',
  'denver',
  'atlanta',
  'miami',
  'san jose',
  'palo alto',
  'mountain view',
  'san diego',
  'california',
  'ca',
  'texas',
  'washington',
  'massachusetts',
  'illinois',
  'new jersey',
];

const INDIA_CHILD_LOCATIONS = [
  'bengaluru',
  'bangalore',
  'mumbai',
  'bombay',
  'pune',
  'surat',
  'hyderabad',
  'chennai',
  'madras',
  'delhi',
  'new delhi',
  'delhi ncr',
  'ncr',
  'noida',
  'greater noida',
  'gurgaon',
  'gurugram',
  'kolkata',
  'calcutta',
  'ahmedabad',
  'jaipur',
  'kochi',
  'cochin',
  'indore',
  'chandigarh',
  'karnataka',
  'maharashtra',
  'gujarat',
  'telangana',
  'tamil nadu',
];

const UK_CHILD_LOCATIONS = [
  'london',
  'manchester',
  'edinburgh',
  'birmingham',
  'cambridge',
  'oxford',
  'england',
  'scotland',
];

/**
 * Unidirectional parent-region expansion (country/state -> child cities/regions).
 * Specific cities never expand upward into parent countries.
 */
const LOCATION_CHILDREN_MAP: Record<string, string[]> = {
  america: US_CHILD_LOCATIONS,
  usa: US_CHILD_LOCATIONS,
  'united states': US_CHILD_LOCATIONS,
  'u.s.': US_CHILD_LOCATIONS,
  'u.s.a.': US_CHILD_LOCATIONS,
  us: US_CHILD_LOCATIONS,
  india: INDIA_CHILD_LOCATIONS,
  uk: UK_CHILD_LOCATIONS,
  'united kingdom': UK_CHILD_LOCATIONS,
  california: ['san francisco', 'sf', 'bay area', 'los angeles', 'san diego', 'san jose', 'palo alto', 'mountain view'],
  texas: ['austin', 'dallas', 'houston'],
  maharashtra: ['mumbai', 'bombay', 'pune', 'nagpur'],
  karnataka: ['bengaluru', 'bangalore', 'mysore', 'mysuru', 'mangalore'],
  gujarat: ['surat', 'ahmedabad', 'vadodara'],
};

const LOCATION_ALIAS_MAP = new Map<string, string[]>();
for (const group of LOCATION_ALIAS_GROUPS) {
  for (const name of group) {
    LOCATION_ALIAS_MAP.set(name, group);
  }
}

const KNOWN_LOCATIONS = new Set<string>([
  ...LOCATION_ALIAS_GROUPS.flat(),
  ...US_CHILD_LOCATIONS,
  ...INDIA_CHILD_LOCATIONS,
  ...UK_CHILD_LOCATIONS,
  'surat',
  'pune',
  'hyderabad',
  'noida',
  'greater noida',
  'ahmedabad',
  'jaipur',
  'indore',
  'chandigarh',
  'lucknow',
  'bhubaneswar',
  'nagpur',
  'vadodara',
  'coimbatore',
  'patna',
  'bhopal',
  'mangalore',
  'india',
  'toronto',
  'vancouver',
  'canada',
  'singapore',
  'dubai',
  'uae',
  'berlin',
  'germany',
  'amsterdam',
  'sydney',
  'melbourne',
  'australia',
  'tokyo',
  'japan',
]);

const NON_LOCATION_MODIFIERS = new Set([
  'experienced',
  'skilled',
  'proficient',
  'fluent',
  'competent',
  'trained',
  'certified',
  'familiar',
  'specializing',
  'specialised',
  'specialized',
  'strong',
  'expert',
  'experts',
  'interested',
]);

const NON_LOCATION_NOUNS = new Set([
  'fintech',
  'healthcare',
  'ecommerce',
  'e-commerce',
  'edtech',
  'saas',
  'b2b',
  'b2c',
  'trading',
  'finance',
  'banking',
  'retail',
  'production',
  'enterprise',
  'startup',
  'startups',
  'tech',
  'systems',
  'services',
  'product',
  'products',
  'security',
  'ai',
  'ml',
  'cloud',
  'backend',
  'frontend',
  'fullstack',
  'mobile',
  'devops',
  'database',
  'databases',
]);

/**
 * Returns normalized location variants including synonyms and unidirectional parent-to-child
 * geographic expansions (e.g. "America" -> "USA", "United States", "New York", "San Francisco").
 */
export function getLocationVariants(location: string): string[] {
  const cleaned = location.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!cleaned) return [];
  const group = LOCATION_ALIAS_MAP.get(cleaned) ?? [cleaned];
  const expanded = new Set<string>([cleaned, ...group]);

  for (const item of [cleaned, ...group]) {
    const children = LOCATION_CHILDREN_MAP[item];
    if (children) {
      for (const child of children) {
        expanded.add(child);
        const childAliases = LOCATION_ALIAS_MAP.get(child);
        if (childAliases) {
          for (const ca of childAliases) expanded.add(ca);
        }
      }
    }
  }

  return Array.from(expanded);
}

/**
 * Splits expanded location variants into safe substring ILIKE terms (>= 3 chars without dots)
 * and short abbreviation terms (<= 2 chars or punctuated like "us", "sf", "ny") that must use word-boundary checks.
 */
export function getLocationFilterMatchers(location: string): {
  ilikeTerms: string[];
  wordBoundaryTerms: string[];
} {
  const variants = getLocationVariants(location);
  const ilikeTerms: string[] = [];
  const wordBoundaryTerms: string[] = [];

  for (const v of variants) {
    if (v.length <= 2 || v.includes('.')) {
      wordBoundaryTerms.push(v);
    } else {
      ilikeTerms.push(v);
    }
  }

  return { ilikeTerms, wordBoundaryTerms };
}

/**
 * Returns true if candidateLocation matches targetLocation, its synonyms, or child geographic locations.
 */
export function matchesLocationValue(candidateLocation: string, targetLocation: string): boolean {
  const normCand = candidateLocation.trim().toLowerCase();
  if (!normCand) return false;
  const variants = getLocationVariants(targetLocation);
  return variants.some((v) => {
    const rx = new RegExp(`\\b${escapeRegExp(v)}\\b`, 'i');
    if (v.length <= 2 || v.includes('.')) {
      return rx.test(normCand);
    }
    return rx.test(normCand) || normCand.includes(v);
  });
}

function isRecognizedLocationPhrase(
  phrase: string,
  hasStrongSpatialPreposition: boolean,
): boolean {
  const cleaned = phrase.trim().replace(/[.,;!?)]+$/, '').replace(/\s+/g, ' ');
  if (!cleaned || cleaned.length > 40 || /\d/.test(cleaned)) return false;

  const lower = cleaned.toLowerCase();
  const words = lower.split(' ').filter(Boolean);
  if (words.length === 0 || words.length > 3) return false;

  // Never treat skills, domain concepts, industry verticals, or prose filler words as locations
  if (SKILL_ALIAS_MAP[lower] || NON_LOCATION_NOUNS.has(lower) || QUERY_PROSE_STOP_WORDS.has(lower)) {
    return false;
  }
  if (
    words.some(
      (w) =>
        Boolean(SKILL_ALIAS_MAP[w]) ||
        NON_LOCATION_NOUNS.has(w) ||
        QUERY_PROSE_STOP_WORDS.has(w),
    )
  ) {
    return false;
  }

  if (KNOWN_LOCATIONS.has(lower)) {
    return true;
  }

  // For explicit spatial phrasing ("located in X", "based in X", "near X"), accept capitalized proper place names
  if (hasStrongSpatialPreposition && /^[A-Z][a-zA-Z.-]*(?:\s+[A-Z][a-zA-Z.-]*)*$/.test(cleaned)) {
    return true;
  }

  return false;
}

function cleanStrippedQuery(text: string): string {
  return text
    .replace(/\s*,\s*(?=,|$)/g, '')
    .replace(/^[,\s]+|[,\s]+$/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/**
 * Extracts mandatory ("in Surat", "near Mumbai", "located in Bangalore") and
 * preferred ("preferably in Pune") location intents from a natural-language query
 * without eating technical terms or company names.
 */
export function extractLocationIntent(normalizedQuery: string): ExtractedLocationIntent {
  let working = normalizedQuery.trim();
  if (!working) {
    return {
      mandatoryLocation: null,
      preferredLocation: null,
      queryWithoutLocation: '',
    };
  }

  let preferredLocation: string | null = null;
  let mandatoryLocation: string | null = null;

  // 1. Check preferred location clauses first so preferences are never converted to mandatory filters
  const preferredPattern =
    /(?:,\s*|\(\s*|\s+|^)(?:preferably|ideally|preferred)\s+(?:based\s+in|located\s+in|living\s+in|from|near|around|in|at)?\s*(?:the\s+)?([A-Za-z][A-Za-z.\s-]{1,40}?)(?=\s*(?:\)|,|;|\band\b|\bwith\b|\bwho\b|\bfor\b|\busing\b|\bknows?\b|$))/gi;

  for (const match of working.matchAll(preferredPattern)) {
    const rawPlace = (match[1] ?? '').trim().replace(/[.,;!?)]+$/, '');
    if (isRecognizedLocationPhrase(rawPlace, true)) {
      preferredLocation = rawPlace;
      const fullMatch = match[0];
      const idx = match.index ?? -1;
      if (idx >= 0) {
        working = cleanStrippedQuery(
          working.slice(0, idx) + ' ' + working.slice(idx + fullMatch.length),
        );
      }
      break;
    }
  }

  // 2. Check mandatory location clauses (including optional "the", e.g. "in the United States")
  const mandatoryPattern =
    /(?:,\s*|\s+|^)(?:(located\s+in|based\s+in|living\s+in|residing\s+in|near|around)|(from|in))\s+(?:the\s+)?([A-Za-z][A-Za-z.\s-]{1,40}?)(?=\s*(?:,|;|\band\b|\bwith\b|\bwho\b|\bfor\b|\busing\b|\bknows?\b|$))/gi;

  for (const match of working.matchAll(mandatoryPattern)) {
    const idx = match.index ?? 0;
    const prefixTokens = working
      .slice(0, idx)
      .trim()
      .toLowerCase()
      .split(/\s+/);
    const prevWord = prefixTokens[prefixTokens.length - 1] ?? '';
    if (NON_LOCATION_MODIFIERS.has(prevWord)) {
      continue;
    }

    const isStrongSpatial = Boolean(match[1]);
    const rawPlace = (match[3] ?? '').trim().replace(/[.,;!?)]+$/, '');
    if (isRecognizedLocationPhrase(rawPlace, isStrongSpatial)) {
      mandatoryLocation = rawPlace;
      const fullMatch = match[0];
      working = cleanStrippedQuery(
        working.slice(0, idx) + ' ' + working.slice(idx + fullMatch.length),
      );
      break;
    }
  }

  return {
    mandatoryLocation,
    preferredLocation,
    queryWithoutLocation: working,
  };
}

const ROLE_MEANING_WORDS = new Set([
  'engineer',
  'engineers',
  'engineering',
  'developer',
  'developers',
  'developing',
  'development',
  'programmer',
  'coder',
  'software',
  'architect',
  'specialist',
  'analyst',
  'lead',
  'senior',
  'junior',
  'mid',
  'staff',
  'principal',
  'associate',
  'intern',
  'full',
  'stack',
  'fullstack',
]);

const GENERIC_QUERY_WRAPPERS = new Set(['openings', 'positions', 'vacancies']);

/**
 * Returns true if the remaining query text carries non-location domain/role/skill terms
 * (false for purely generic wrappers like "Find jobs", "jobs", or "openings" left after
 * location or company extraction).
 */
export function hasMeaningfulSearchTerms(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  if (extractQueryRequirements(trimmed).hasExtractableRequirements) {
    return true;
  }
  const tokens = trimmed
    .toLowerCase()
    .split(/[^a-z0-9+#.]+/)
    .map((t) => t.trim())
    .filter(
      (t) =>
        t.length >= 2 &&
        !GENERIC_QUERY_WRAPPERS.has(t) &&
        (ROLE_MEANING_WORDS.has(t) || !QUERY_PROSE_STOP_WORDS.has(t)),
    );
  return tokens.length > 0;
}

export interface RegisteredCompanyRef {
  id: string;
  name: string;
  normalizedName: string;
}

export interface ExtractedCompanyIntent {
  matchedCompanyIds: string[];
  matchedCompanyNames: string[];
  matchedPhrase: string | null;
  queryWithoutCompany: string;
  isCompanyOnly: boolean;
}

function isDisallowedCompanyPrefixPhrase(phrase: string): boolean {
  const lower = phrase.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!lower || lower.length < 2) return true;
  if (QUERY_PROSE_STOP_WORDS.has(lower) || SKILL_ALIAS_MAP[lower] || KNOWN_LOCATIONS.has(lower)) {
    return true;
  }
  if (NON_LOCATION_NOUNS.has(lower)) return true;
  const words = lower.split(' ').filter(Boolean);
  if (words.length === 1 && words[0].length < 3) return true;
  if (words.every((w) => QUERY_PROSE_STOP_WORDS.has(w))) return true;
  return false;
}

function matchRegisteredCompanies(
  phrase: string,
  companies: RegisteredCompanyRef[],
  allowPrefix: boolean,
): RegisteredCompanyRef[] {
  const lower = phrase.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!lower || lower.length < 2) return [];

  const exact = companies.filter((c) => c.normalizedName === lower || c.name.trim().toLowerCase() === lower);
  if (!allowPrefix || isDisallowedCompanyPrefixPhrase(lower)) {
    return exact;
  }

  const prefix = companies.filter((c) => {
    const norm = c.normalizedName || c.name.trim().toLowerCase();
    return norm === lower || norm.startsWith(`${lower} `);
  });

  if (prefix.length > 0) return prefix;
  return exact;
}

/**
 * Resolves explicit or standalone company names dynamically against registered DB companies.
 * Never hardcodes company names. Strips the matched company reference from the remaining role query
 * so role-only embeddings can rank jobs independently of company identity.
 */
export function extractCompanyIntent(
  query: string,
  registeredCompanies: RegisteredCompanyRef[],
): ExtractedCompanyIntent {
  const empty: ExtractedCompanyIntent = {
    matchedCompanyIds: [],
    matchedCompanyNames: [],
    matchedPhrase: null,
    queryWithoutCompany: query.trim(),
    isCompanyOnly: false,
  };

  const working = query.trim();
  if (!working || registeredCompanies.length === 0) {
    return empty;
  }

  const sortedCompanies = [...registeredCompanies].sort((a, b) => b.name.length - a.name.length);

  // 1. Explicit company preposition phrasing: "at Google", "for Jane Street", "from Google", "@ Google"
  const prepPattern =
    /(?:,\s*|\s+|^)(?:at|for|from|with|@)\s+(?:the\s+)?([A-Za-z0-9][A-Za-z0-9.&'’ -]{1,60}?)(?=\s*(?:,|;|\bin\b|\bnear\b|\baround\b|\blocated\b|\bbased\b|\bpreferably\b|\bwith\b|\bwho\b|\busing\b|$))/gi;

  for (const match of working.matchAll(prepPattern)) {
    const rawPhrase = (match[1] ?? '').trim().replace(/[.,;!?)]+$/, '').replace(/\s+/g, ' ');
    if (!rawPhrase) continue;
    const matched = matchRegisteredCompanies(rawPhrase, sortedCompanies, true);
    if (matched.length > 0) {
      const idx = match.index ?? -1;
      const fullMatch = match[0];
      const stripped =
        idx >= 0
          ? cleanStrippedQuery(working.slice(0, idx) + ' ' + working.slice(idx + fullMatch.length))
          : working;
      return {
        matchedCompanyIds: matched.map((c) => c.id),
        matchedCompanyNames: matched.map((c) => c.name),
        matchedPhrase: rawPhrase,
        queryWithoutCompany: stripped,
        isCompanyOnly: !hasMeaningfulSearchTerms(stripped),
      };
    }
  }

  // 2. Standalone company query: e.g. "Google", "Jane Street"
  const standaloneMatches = matchRegisteredCompanies(working, sortedCompanies, true);
  if (standaloneMatches.length > 0) {
    return {
      matchedCompanyIds: standaloneMatches.map((c) => c.id),
      matchedCompanyNames: standaloneMatches.map((c) => c.name),
      matchedPhrase: working,
      queryWithoutCompany: '',
      isCompanyOnly: true,
    };
  }

  // 3. Embedded exact registered company name without preposition: e.g. "Google software engineering jobs"
  for (const comp of sortedCompanies) {
    const compName = comp.name.trim();
    if (!compName || isDisallowedCompanyPrefixPhrase(compName)) continue;
    const rx = new RegExp(`(?:^|\\s)(${escapeRegExp(compName)})(?=\\s|$|[,;.)])`, 'i');
    const hit = working.match(rx);
    if (hit && hit.index !== undefined) {
      const matched = matchRegisteredCompanies(compName, sortedCompanies, false);
      const start = hit.index + (hit[0].startsWith(hit[1]) ? 0 : hit[0].indexOf(hit[1]));
      const stripped = cleanStrippedQuery(
        working.slice(0, start) + ' ' + working.slice(start + hit[1].length),
      );
      return {
        matchedCompanyIds: matched.map((c) => c.id),
        matchedCompanyNames: matched.map((c) => c.name),
        matchedPhrase: hit[1],
        queryWithoutCompany: stripped,
        isCompanyOnly: !hasMeaningfulSearchTerms(stripped),
      };
    }
  }

  return empty;
}
