import { describe, expect, it } from 'vitest';
import {
  buildCandidateSearchParams,
  getResetDiscoveryState,
} from '../../client/src/pages/recruiter/candidateSearchFilters.js';
import {
  calibrateSemanticSimilarity,
  computeProfileCompleteness,
  computeSkillMatch,
  scoreCandidateForJob,
  scoreCandidateForQuery,
  scoreJobForQuery,
  type MatchableCandidate,
} from '../src/services/matching.service.js';
import {
  extractCompanyIntent,
  extractLocationIntent,
  extractQueryRequirements,
  getLocationVariants,
  hasMeaningfulSearchTerms,
  matchesLocationValue,
  normalizeSearchQuery,
  normalizeSkillCanonical,
} from '../src/services/query-normalization.service.js';

describe('M10 Natural-Language Skill Matching, Technology Aliases & Typo Tolerance', () => {
  const fullStackCandidate: MatchableCandidate = {
    location: 'Bengaluru',
    summary: 'Full Stack Developer building REST APIs with Node.js/Express and React interfaces.',
    skills: ['Node.js', 'Express', 'React', 'JavaScript', 'PostgreSQL'],
    experience: [
      {
        company: 'Acme Web',
        title: 'Full Stack Developer',
        startDate: '2021-01',
        endDate: '2024-06',
        description: 'Built backend services in Node.js and Express and frontend apps in React.',
      },
    ],
    education: [],
  };

  const frontendOnlyCandidate: MatchableCandidate = {
    location: 'Bengaluru',
    summary: 'UI engineer crafting accessible React and TypeScript interfaces.',
    skills: ['React', 'TypeScript', 'CSS', 'Tailwind CSS'],
    experience: [
      {
        company: 'UI Studio',
        title: 'Frontend Engineer',
        startDate: '2022-01',
        endDate: '2024-06',
        description: 'Implemented component libraries in React.',
      },
    ],
    education: [],
  };

  const backendOnlyCandidate: MatchableCandidate = {
    location: 'Bengaluru',
    summary: 'Backend systems developer focusing on Node.js services and PostgreSQL databases.',
    skills: ['Node.js', 'Express', 'PostgreSQL', 'Docker'],
    experience: [
      {
        company: 'Core APIs',
        title: 'Backend Engineer',
        startDate: '2021-06',
        endDate: '2024-06',
        description: 'Designed distributed REST APIs and database schemas.',
      },
    ],
    education: [],
  };

  const titleOnlyCandidate: MatchableCandidate = {
    location: 'Remote',
    summary: '',
    skills: [],
    experience: [
      {
        company: 'Silent Co',
        title: 'Backend Engineer',
        startDate: '2022-01',
        endDate: '2024-01',
        description: '',
      },
    ],
    education: [],
  };

  it('matches "a backend engineer who also knows frontend engineering" against Full Stack candidate skills and gives partial credit to specialists', () => {
    const query = 'a backend engineer who also knows frontend engineering';

    const extracted = extractQueryRequirements(query);
    expect(extracted.concepts.map((c) => c.id)).toEqual(['backend', 'frontend']);
    expect(extracted.explicitSkills).toEqual([]);

    // Deterministic mode
    const fsDet = scoreCandidateForQuery(query, fullStackCandidate, [], null);
    const feDet = scoreCandidateForQuery(query, frontendOnlyCandidate, [], null);
    const beDet = scoreCandidateForQuery(query, backendOnlyCandidate, [], null);
    const titleOnlyDet = scoreCandidateForQuery(query, titleOnlyCandidate, [], null);

    expect(fsDet.mode).toBe('deterministic');
    expect(fsDet.skillScore).toBe(100);
    expect(fsDet.matchedSkills).toEqual(
      expect.arrayContaining(['Node.js', 'Express', 'React', 'JavaScript', 'PostgreSQL']),
    );
    expect(feDet.skillScore).toBe(50);
    expect(beDet.skillScore).toBe(50);
    expect(fsDet.matchScore).toBeGreaterThan(feDet.matchScore);
    expect(fsDet.matchScore).toBeGreaterThan(beDet.matchScore);
    // Title-only candidate must NOT receive automatic skill credit without skills/evidence
    expect(titleOnlyDet.skillScore).toBe(0);

    // Hybrid mode
    const fsHyb = scoreCandidateForQuery(query, fullStackCandidate, [], 0.78);
    const feHyb = scoreCandidateForQuery(query, frontendOnlyCandidate, [], 0.65);
    const beHyb = scoreCandidateForQuery(query, backendOnlyCandidate, [], 0.65);

    expect(fsHyb.mode).toBe('hybrid');
    expect(fsHyb.skillScore).toBe(100);
    expect(fsHyb.matchScore).toBeGreaterThan(feHyb.matchScore);
    expect(fsHyb.matchScore).toBeGreaterThan(beHyb.matchScore);
  });

  it('normalizes common technology aliases consistently across queries and candidate skills', () => {
    expect(normalizeSkillCanonical('NodeJS')).toBe('node.js');
    expect(normalizeSkillCanonical('Node.js')).toBe('node.js');
    expect(normalizeSkillCanonical('ReactJS')).toBe('react');
    expect(normalizeSkillCanonical('Postgres')).toBe('postgresql');
    expect(normalizeSkillCanonical('JS')).toBe('javascript');
    expect(normalizeSkillCanonical('TS')).toBe('typescript');

    // Structured Skills filter with aliases
    const aliasFilter = computeSkillMatch(
      ['NodeJS', 'ReactJS', 'Postgres', 'JS'],
      fullStackCandidate.skills,
    );
    expect(aliasFilter.score).toBe(100);
    expect(aliasFilter.missingSkills).toEqual([]);

    // Free-text query mentioning aliases
    const nlAlias = scoreCandidateForQuery(
      'Looking for NodeJS, ReactJS, and Postgres developer',
      fullStackCandidate,
      [],
      null,
    );
    expect(nlAlias.skillScore).toBe(100);
    expect(nlAlias.matchedSkills).toEqual(
      expect.arrayContaining(['Node.js', 'React', 'PostgreSQL']),
    );
  });

  it('corrects common misspellings and conservative skill typos while preserving original query and avoiding proper noun corruption', () => {
    const misspelled = normalizeSearchQuery('backand enginnering with typescipt and kubernets');
    expect(misspelled.originalQuery).toBe('backand enginnering with typescipt and kubernets');
    expect(misspelled.normalizedQuery).toBe('backend engineering with typescript and kubernetes');
    expect(misspelled.wasNormalized).toBe(true);

    const quantMisspelled = normalizeSearchQuery('quantitive trading jobs');
    expect(quantMisspelled.originalQuery).toBe('quantitive trading jobs');
    expect(quantMisspelled.normalizedQuery).toBe('quantitative trading jobs');

    // Unfamiliar terms, technologies, and company names must NOT be altered
    for (const safeQuery of [
      'Google',
      'Jane Street',
      'Backbase',
      'Databricks',
      'Quantix',
      'Zerodha',
      'SvelteKit',
      'Deno',
      'Zig',
    ]) {
      const res = normalizeSearchQuery(safeQuery);
      expect(res.normalizedQuery).toBe(safeQuery);
      expect(res.wasNormalized).toBe(false);
    }

    // Typo-tolerant scoring on misspelled candidate query
    const typoMatch = scoreCandidateForQuery(
      'backand and frontand enginnering',
      fullStackCandidate,
      [],
      null,
    );
    expect(typoMatch.skillScore).toBe(100);

    // Typo-tolerant job query scoring
    const jobTypoMatch = scoreJobForQuery(
      'quantitive trading',
      {
        title: 'Algorithmic Trader',
        companyName: 'Jane Street',
        description: 'Quantitative trading and statistical modeling.',
        skillsRequired: ['Python', 'C++'],
        workMode: 'onsite',
        employmentType: 'full_time',
        location: 'Mumbai',
        experienceMinYears: 1,
        experienceMaxYears: 5,
        industry: 'Trading',
      },
      null,
    );
    expect(jobTypoMatch.isRelevant).toBe(true);
    expect(jobTypoMatch.matchScore).toBeGreaterThan(40);
  });

  it('does not penalize hybrid scores for generic prose queries without technical requirements', () => {
    const genericHyb = scoreCandidateForQuery(
      'collaborative mentor for fast-growing startup',
      fullStackCandidate,
      [],
      0.8,
    );
    expect(genericHyb.mode).toBe('hybrid');
    expect(genericHyb.rawCosineSimilarity).toBeCloseTo(0.8, 4);
    expect(genericHyb.semanticScore).toBe(100);
    expect(genericHyb.skillScore).toBe(0);
    expect(genericHyb.matchScore).toBe(genericHyb.semanticScore);
    expect(genericHyb.missingSkills).toEqual([]);
  });

  it('keeps strict matching and missingSkills when structured Skills filters are supplied', () => {
    const strictRes = scoreCandidateForQuery(
      'backend developer',
      fullStackCandidate,
      ['Rust', 'Go', 'NodeJS'],
      0.7,
    );
    expect(strictRes.skillScore).toBe(33);
    expect(strictRes.matchedSkills).toEqual(['NodeJS']);
    expect(strictRes.missingSkills).toEqual(['Rust', 'Go']);
  });

  it('extracts mandatory vs preferred NL locations safely without corrupting technical skills or company names', () => {
    expect(extractLocationIntent('Find backend developers in Surat')).toEqual({
      mandatoryLocation: 'Surat',
      preferredLocation: null,
      queryWithoutLocation: 'Find backend developers',
    });

    expect(extractLocationIntent('React developers near Mumbai')).toEqual({
      mandatoryLocation: 'Mumbai',
      preferredLocation: null,
      queryWithoutLocation: 'React developers',
    });

    expect(extractLocationIntent('Full stack engineers located in Bangalore')).toEqual({
      mandatoryLocation: 'Bangalore',
      preferredLocation: null,
      queryWithoutLocation: 'Full stack engineers',
    });

    expect(extractLocationIntent('Find frontend developers, preferably in Pune')).toEqual({
      mandatoryLocation: null,
      preferredLocation: 'Pune',
      queryWithoutLocation: 'Find frontend developers',
    });

    // Negative safety checks: must NOT strip technologies or companies after "in"/"from"
    expect(extractLocationIntent('developers experienced in React')).toEqual({
      mandatoryLocation: null,
      preferredLocation: null,
      queryWithoutLocation: 'developers experienced in React',
    });
    expect(extractLocationIntent('engineers from Google')).toEqual({
      mandatoryLocation: null,
      preferredLocation: null,
      queryWithoutLocation: 'engineers from Google',
    });

    // Preferred location boosts matching candidate in Pune without rejecting Bengaluru candidate
    const puneFrontend = { ...frontendOnlyCandidate, location: 'Pune, India' };
    const puneScore = scoreCandidateForQuery('Find frontend developers', puneFrontend, [], 0.7, {
      preferredLocation: 'Pune',
    });
    const blrScore = scoreCandidateForQuery(
      'Find frontend developers',
      frontendOnlyCandidate,
      [],
      0.7,
      { preferredLocation: 'Pune' },
    );
    expect(puneScore.matchScore).toBeGreaterThan(blrScore.matchScore);
    expect(puneScore.evidence).toContain('Preferred location match: Pune, India');
  });

  it('selects hybrid vs deterministic mode strictly from embedding readiness and model compatibility', () => {
    const job = {
      title: 'Backend Engineer',
      companyName: 'HireFlow',
      description: 'Build Node.js APIs.',
      skillsRequired: ['Node.js'],
      workMode: 'remote',
      employmentType: 'full_time',
      location: 'Remote',
      experienceMinYears: 1,
      experienceMaxYears: 5,
      embedding: [0.8, 0.6],
      embeddingStatus: 'ready' as const,
      embeddingModel: 'gemini-embedding-001',
    };

    const readyCand = { ...fullStackCandidate, embedding: [0.8, 0.6], embeddingStatus: 'ready' as const, embeddingModel: 'gemini-embedding-001' };
    expect(scoreCandidateForJob(job, readyCand).mode).toBe('hybrid');

    const pendingCand = { ...fullStackCandidate, embedding: null, embeddingStatus: 'pending' as const, embeddingModel: null };
    const pendingMatch = scoreCandidateForJob(job, pendingCand);
    expect(pendingMatch.mode).toBe('deterministic');
    expect(pendingMatch.evidence).toContain('Scored using deterministic skill & keyword fallback');

    const mismatchCand = { ...readyCand, embeddingModel: 'other-embedding-model' };
    expect(scoreCandidateForJob(job, mismatchCand).mode).toBe('deterministic');
  });

  it('resets RecruiterCandidatesPage filters, pagination, stale results, and default API request parameters synchronously', () => {
    // Simulate active search + structured filters on page 3 before reset
    const activeParams = buildCandidateSearchParams(
      {
        q: 'backand engineers in Surat',
        skills: 'NodeJS, Postgres',
        location: 'Surat',
        minExp: '2',
        maxExp: '6',
        availability: 'actively_looking',
      },
      3,
      20,
    );
    expect(activeParams.page).toBe(3);
    expect(activeParams.q).toBe('backand engineers in Surat');

    const resetState = getResetDiscoveryState<{ userId: string }>();
    expect(resetState.filters).toEqual({
      q: '',
      skills: '',
      location: '',
      minExp: '',
      maxExp: '',
      availability: '',
    });
    expect(resetState.candidates).toEqual([]);
    expect(resetState.page).toBe(1);
    expect(resetState.totalPages).toBe(1);
    expect(resetState.total).toBe(0);
    expect(resetState.error).toBeNull();
    expect(resetState.requestParams).toEqual({
      q: '',
      skills: '',
      location: '',
      minExp: undefined,
      maxExp: undefined,
      availability: '',
      page: 1,
      limit: 20,
    });
  });

  it('expands country/state hierarchies unidirectionally and recognizes SQL/NoSQL implied skills for Full Stack ranking', () => {
    // Country "America" / "United States" matches US cities, while city "San Francisco" stays specific
    expect(extractLocationIntent('Find jobs in the United States')).toEqual({
      mandatoryLocation: 'United States',
      preferredLocation: null,
      queryWithoutLocation: 'Find jobs',
    });
    expect(extractLocationIntent('Find jobs in America')).toEqual({
      mandatoryLocation: 'America',
      preferredLocation: null,
      queryWithoutLocation: 'Find jobs',
    });

    const americaVariants = getLocationVariants('America');
    expect(americaVariants).toEqual(
      expect.arrayContaining(['usa', 'united states', 'new york', 'san francisco']),
    );
    expect(matchesLocationValue('San Francisco, USA', 'America')).toBe(true);
    expect(matchesLocationValue('New York', 'America')).toBe(true);
    expect(matchesLocationValue('Bengaluru, India', 'America')).toBe(false);

    // City filter must NOT expand upward to other US cities
    expect(matchesLocationValue('New York', 'San Francisco')).toBe(false);
    expect(matchesLocationValue('San Francisco, USA', 'San Francisco')).toBe(true);

    // Full Stack candidate with PostgreSQL & MongoDB satisfies SQL & NoSQL requirements
    const fullStackJob = {
      title: 'Full Stack Developer',
      companyName: 'Google',
      description: 'Build full stack React and Node.js applications with relational and NoSQL databases.',
      skillsRequired: ['TypeScript', 'React', 'Node.js', 'SQL', 'NoSQL'],
      workMode: 'hybrid',
      employmentType: 'full_time',
      location: 'Bengaluru, India',
      experienceMinYears: 0,
      experienceMaxYears: null,
      embedding: [0.8, 0.6],
      embeddingStatus: 'ready' as const,
      embeddingModel: 'gemini-embedding-001',
    };
    const hrJob = {
      title: 'HR Manager',
      companyName: 'Google',
      description: 'Lead people operations and recruiting.',
      skillsRequired: ['Communication Skills'],
      workMode: 'onsite',
      employmentType: 'full_time',
      location: 'San Francisco, USA',
      experienceMinYears: 0,
      experienceMaxYears: null,
      embedding: [0.8, 0.6],
      embeddingStatus: 'ready' as const,
      embeddingModel: 'gemini-embedding-001',
    };
    const fullStackCandWithDb = {
      ...fullStackCandidate,
      skills: ['TypeScript', 'React', 'Node.js', 'PostgreSQL', 'MongoDB'],
      embedding: [0.8, 0.6],
      embeddingStatus: 'ready' as const,
      embeddingModel: 'gemini-embedding-001',
    };

    const fsMatch = scoreCandidateForJob(fullStackJob, fullStackCandWithDb);
    const hrMatch = scoreCandidateForJob(hrJob, fullStackCandWithDb);
    expect(fsMatch.skillScore).toBe(100);
    expect(fsMatch.matchedSkills).toEqual(
      expect.arrayContaining(['TypeScript', 'React', 'Node.js', 'SQL', 'NoSQL']),
    );
    expect(fsMatch.missingSkills).toEqual([]);
    expect(fsMatch.matchScore).toBeGreaterThan(hrMatch.matchScore);
  });

  it('handles broad domain queries ("software engineering jobs") accurately: excludes HR Manager even with high similarity, ranks Quantitative Developer & Full Stack strongly, and preserves company search', () => {
    const quantDevJob = {
      title: 'Quantitative Developer',
      companyName: 'Jane Street',
      industry: 'Hedge Fund',
      description:
        'A Quantitative Developer designs, builds, optimizes, and maintains the code, data pipelines, and trading infrastructure behind quantitative finance models.',
      skillsRequired: ['C++', 'DSA', 'Competitive programming'],
      workMode: 'onsite',
      employmentType: 'full_time',
      location: 'London, UK',
      experienceMinYears: 1,
      experienceMaxYears: null,
    };

    const fullStackJob = {
      title: 'Full Stack Developer',
      companyName: 'Google',
      industry: 'Software Development',
      description:
        'Work across client-side interfaces and large-scale distributed back-end systems.',
      skillsRequired: ['TypeScript', 'React', 'Node.js', 'SQL', 'NoSQL'],
      workMode: 'hybrid',
      employmentType: 'full_time',
      location: 'Bengaluru, India',
      experienceMinYears: 0,
      experienceMaxYears: null,
    };

    const quantTraderJob = {
      title: 'Quantitative Trader',
      companyName: 'Jane Street',
      industry: 'Hedge Fund',
      description:
        'Uses data, statistical models, and code to build, run, and manage systematic trading strategies in live markets with P&L accountability.',
      skillsRequired: [
        'Probability',
        'statistics',
        'stochastic calculus',
        'linear algebra',
        'optimization',
        'game theory',
        'Python',
        'C++',
      ],
      workMode: 'onsite',
      employmentType: 'full_time',
      location: 'New York',
      experienceMinYears: 0,
      experienceMaxYears: null,
    };

    const hrJob = {
      title: 'HR Manager',
      companyName: 'Google',
      industry: 'Software Development',
      description:
        'Oversees people operations, hiring, onboarding, employee relations, performance management, and labor-law compliance.',
      skillsRequired: ['Communication Skills'],
      workMode: 'onsite',
      employmentType: 'full_time',
      location: 'San Francisco, USA',
      experienceMinYears: 0,
      experienceMaxYears: null,
    };

    const hrRecruitingEngineersJob = {
      title: 'HR Manager',
      companyName: 'Google',
      industry: 'Software Development',
      description:
        'Partner with software engineering teams on recruiting, onboarding, and people operations.',
      skillsRequired: ['Recruiting', 'Communication Skills'],
      workMode: 'onsite',
      employmentType: 'full_time',
      location: 'San Francisco, USA',
      experienceMinYears: 0,
      experienceMaxYears: null,
    };

    const extracted = extractQueryRequirements('software engineering jobs');
    expect(extracted.concepts.map((c) => c.id)).toEqual(['software_engineering']);

    // Hybrid mode: HR Manager scores low semantically on live embeddings (~0.56 -> cal 18) and
    // has no software-engineering domain evidence, so it stays excluded. Deterministic fallback
    // (no embeddings) also excludes HR Manager even if it mentions recruiting software engineers.
    const hrRes = scoreJobForQuery('software engineering jobs', hrJob, 0.562);
    const hrRecruitingRes = scoreJobForQuery(
      'software engineering jobs',
      hrRecruitingEngineersJob,
      0.57,
    );
    expect(hrRes.isRelevant).toBe(false);
    expect(hrRecruitingRes.isRelevant).toBe(false);
    expect(scoreJobForQuery('software engineering jobs', hrRecruitingEngineersJob, null).isRelevant).toBe(false);

    // Quantitative Developer & Full Stack Developer score strongly with matched skills
    const qdRes = scoreJobForQuery('software engineering jobs', quantDevJob, 0.65);
    const fsRes = scoreJobForQuery('software engineering jobs', fullStackJob, 0.64);
    const qtRes = scoreJobForQuery('software engineering jobs', quantTraderJob, 0.62);

    expect(qdRes.isRelevant).toBe(true);
    expect(qdRes.skillScore).toBe(100);
    expect(qdRes.matchedSkills).toEqual(
      expect.arrayContaining(['C++', 'DSA', 'Competitive programming']),
    );
    expect(fsRes.isRelevant).toBe(true);
    expect(fsRes.skillScore).toBe(100);
    expect(fsRes.matchedSkills).toEqual(
      expect.arrayContaining(['TypeScript', 'React', 'Node.js', 'SQL', 'NoSQL']),
    );
    expect(qdRes.matchScore).toBeGreaterThan(qtRes.matchScore);
    expect(fsRes.matchScore).toBeGreaterThan(qtRes.matchScore);

    // Deterministic fallback mode behaves consistently
    expect(scoreJobForQuery('software engineering jobs', hrJob, null).isRelevant).toBe(false);
    expect(scoreJobForQuery('software engineering jobs', quantDevJob, null).skillScore).toBe(100);
    expect(scoreJobForQuery('software engineering jobs', fullStackJob, null).skillScore).toBe(100);

    // Other broad domain queries: HR Manager stays excluded at realistic low semantic similarity
    // and in deterministic fallback (no embeddings), while matching roles remain included.
    expect(scoreJobForQuery('frontend development', hrJob, 0.56).isRelevant).toBe(false);
    expect(scoreJobForQuery('frontend development', hrJob, null).isRelevant).toBe(false);
    expect(scoreJobForQuery('frontend development', fullStackJob, 0.62).isRelevant).toBe(true);
    expect(scoreJobForQuery('backend development', hrJob, 0.56).isRelevant).toBe(false);
    expect(scoreJobForQuery('backend development', hrJob, null).isRelevant).toBe(false);
    expect(scoreJobForQuery('backend development', fullStackJob, 0.65).isRelevant).toBe(true);
    expect(scoreJobForQuery('data science jobs', hrJob, 0.56).isRelevant).toBe(false);
    expect(scoreJobForQuery('data science jobs', hrJob, null).isRelevant).toBe(false);
    expect(scoreJobForQuery('data science jobs', quantTraderJob, 0.64).isRelevant).toBe(true);

    // Explicit company search ("Google") still discovers Google's HR Manager
    expect(scoreJobForQuery('Google', hrJob, 0.6).isRelevant).toBe(true);
  });

  it('Phase A: resolves registered companies dynamically, preserves meaningful domain queries, and handles combined company+role queries', () => {
    const registeredCompanies = [
      { id: 'c-google', name: 'Google', normalizedName: 'google' },
      { id: 'c-jane', name: 'Jane Street', normalizedName: 'jane street' },
      { id: 'c-bio', name: 'BioSynth Health', normalizedName: 'biosynth health' },
    ];

    // Company-only searches
    const googleOnly = extractCompanyIntent('Google', registeredCompanies);
    expect(googleOnly.matchedCompanyIds).toEqual(['c-google']);
    expect(googleOnly.isCompanyOnly).toBe(true);

    const janeOnly = extractCompanyIntent('Jane Street', registeredCompanies);
    expect(janeOnly.matchedCompanyIds).toEqual(['c-jane']);
    expect(janeOnly.isCompanyOnly).toBe(true);

    const jobsAtGoogle = extractCompanyIntent('Jobs at Google', registeredCompanies);
    expect(jobsAtGoogle.matchedCompanyIds).toEqual(['c-google']);
    expect(jobsAtGoogle.isCompanyOnly).toBe(true);

    // Combined company + role search strips company and keeps role query meaningful
    const sweAtGoogle = extractCompanyIntent(
      'Software engineering jobs at Google',
      registeredCompanies,
    );
    expect(sweAtGoogle.matchedCompanyIds).toEqual(['c-google']);
    expect(sweAtGoogle.isCompanyOnly).toBe(false);
    expect(sweAtGoogle.queryWithoutCompany).toBe('Software engineering jobs');
    expect(hasMeaningfulSearchTerms(sweAtGoogle.queryWithoutCompany)).toBe(true);

    // Regression: broad domain/role phrases must always be treated as meaningful search terms
    expect(hasMeaningfulSearchTerms('software engineering jobs')).toBe(true);
    expect(hasMeaningfulSearchTerms('Full stack developer')).toBe(true);
    expect(hasMeaningfulSearchTerms('programmer who builds web apps')).toBe(true);
    expect(hasMeaningfulSearchTerms('Jobs')).toBe(false);
    expect(hasMeaningfulSearchTerms('Find jobs')).toBe(false);
    expect(hasMeaningfulSearchTerms('openings')).toBe(false);

    // Unmapped role + company search: must stay role-query + company filter (never company-only)
    const patentAtGoogle = extractCompanyIntent(
      'patent attorney jobs at Google',
      registeredCompanies,
    );
    expect(patentAtGoogle.matchedCompanyIds).toEqual(['c-google']);
    expect(patentAtGoogle.isCompanyOnly).toBe(false);
    expect(patentAtGoogle.queryWithoutCompany).toBe('patent attorney jobs');
    expect(hasMeaningfulSearchTerms(patentAtGoogle.queryWithoutCompany)).toBe(true);

    // Unrecognized companies and non-company phrases do not trigger false filters
    expect(extractCompanyIntent('software engineering jobs', registeredCompanies).matchedCompanyIds).toEqual([]);
    expect(extractCompanyIntent('Jobs at UnknownCorp', registeredCompanies).matchedCompanyIds).toEqual([]);
    expect(extractCompanyIntent('backend engineer with React', registeredCompanies).matchedCompanyIds).toEqual([]);
    expect(extractCompanyIntent('for backend development', registeredCompanies).matchedCompanyIds).toEqual([]);

    // Embedded company name without preposition
    const embeddedJane = extractCompanyIntent(
      'Jane Street quantitative trader',
      registeredCompanies,
    );
    expect(embeddedJane.matchedCompanyIds).toEqual(['c-jane']);
    expect(embeddedJane.isCompanyOnly).toBe(false);
    expect(embeddedJane.queryWithoutCompany).toBe('quantitative trader');

    // Unmapped synthetic professions are still discoverable semantically via scoreJobForQuery
    const firmwareJob = {
      title: 'Embedded Firmware Engineer',
      companyName: 'SynthCorp',
      industry: 'Electronics',
      location: 'Munich',
      workMode: 'onsite',
      employmentType: 'full_time',
      experienceMinYears: 2,
      experienceMaxYears: 5,
      skillsRequired: ['C', 'RTOS', 'SPI', 'I2C'],
      description: 'Develop low-level microcontroller drivers and optimize real-time firmware.',
    };
    const clinicalJob = {
      title: 'Clinical Trial Coordinator',
      companyName: 'BioSynth Health',
      industry: 'Healthcare',
      location: 'Boston',
      workMode: 'hybrid',
      employmentType: 'full_time',
      experienceMinYears: 1,
      experienceMaxYears: 4,
      skillsRequired: ['GCP', 'IRB Compliance', 'EDC Systems'],
      description: 'Coordinate patient enrollment and manage clinical research protocols.',
    };

    expect(scoreJobForQuery('microcontroller driver developer', firmwareJob, 0.72).isRelevant).toBe(true);
    expect(scoreJobForQuery('medical research study management', clinicalJob, 0.68).isRelevant).toBe(true);
    expect(scoreJobForQuery('microcontroller driver developer', clinicalJob, 0.51).isRelevant).toBe(false);
  });

  it('Phase B: calibrates separate cosine spaces, removes generic lexical false positives, fixes UI/UX design routing, and handles sparse profiles', () => {
    // 1. Separate calibration bands: symmetric candidate->job has higher noise floor than query->job
    expect(calibrateSemanticSimilarity(0.54, 'queryToJob')).toBe(0);
    expect(calibrateSemanticSimilarity(0.60, 'queryToJob')).toBe(50);
    expect(calibrateSemanticSimilarity(0.75, 'queryToJob')).toBe(100);
    expect(calibrateSemanticSimilarity(0.66, 'candidateToJob')).toBe(0);
    expect(calibrateSemanticSimilarity(0.667, 'candidateToJob')).toBeLessThan(15);
    expect(calibrateSemanticSimilarity(0.88, 'candidateToJob')).toBe(100);
    // Clamped safely at bounds
    expect(calibrateSemanticSimilarity(0.1, 'queryToJob')).toBe(0);
    expect(calibrateSemanticSimilarity(0.99, 'queryToJob')).toBe(100);

    const fullStackJob = {
      title: 'Full Stack Developer',
      companyName: 'Google',
      industry: 'Software Development',
      description: 'Work across client-side interfaces and large-scale distributed back-end systems.',
      skillsRequired: ['TypeScript', 'React', 'Node.js', 'SQL', 'NoSQL'],
      workMode: 'hybrid',
      employmentType: 'full_time',
      location: 'Bengaluru, India',
      experienceMinYears: 0,
      experienceMaxYears: null,
    };
    const hrJob = {
      title: 'HR Manager',
      companyName: 'Google',
      industry: 'Software Development',
      description: 'Oversees people operations, hiring, onboarding, performance management, and compliance.',
      skillsRequired: ['Communication Skills'],
      workMode: 'onsite',
      employmentType: 'full_time',
      location: 'San Francisco, USA',
      experienceMinYears: 0,
      experienceMaxYears: null,
    };
    const designerJob = {
      title: 'Product Designer',
      companyName: 'Google',
      industry: 'Software Development',
      description: 'Conduct user interviews, create wireframes and interactive prototypes, maintain the visual design system.',
      skillsRequired: ['Figma', 'User Research', 'Prototyping', 'Design Systems'],
      workMode: 'hybrid',
      employmentType: 'full_time',
      location: 'London, UK',
      experienceMinYears: 2,
      experienceMaxYears: 6,
    };
    const clinicalJob = {
      title: 'Clinical Trial Coordinator',
      companyName: 'BioSynth Health',
      industry: 'Healthcare',
      description: 'Coordinate patient enrollment, manage clinical research protocols, oversee regulatory documentation.',
      skillsRequired: ['GCP', 'IRB Compliance', 'EDC Systems'],
      workMode: 'onsite',
      employmentType: 'full_time',
      location: 'Boston, USA',
      experienceMinYears: 1,
      experienceMaxYears: 4,
    };
    const firmwareJob = {
      title: 'Embedded Firmware Engineer',
      companyName: 'SiliconCraft',
      industry: 'Semiconductors',
      description: 'Develop low-level microcontroller drivers and optimize real-time firmware.',
      skillsRequired: ['C', 'RTOS', 'SPI', 'I2C'],
      workMode: 'onsite',
      employmentType: 'full_time',
      location: 'Munich, Germany',
      experienceMinYears: 2,
      experienceMaxYears: 6,
    };

    // 2. "programmer who builds web apps" retains Full Stack Developer (raw cos 0.608 -> calibrated >= 50)
    const webAppMatch = scoreJobForQuery('programmer who builds web apps', fullStackJob, 0.608);
    expect(webAppMatch.isRelevant).toBe(true);
    expect(webAppMatch.semanticScore).toBeGreaterThanOrEqual(50);
    expect(webAppMatch.rawCosineSimilarity).toBeCloseTo(0.608, 3);

    // 3. Generic lexical hits ("management", "research", "developer") do NOT pass unrelated jobs
    expect(scoreJobForQuery('quantitative modeling and risk management', hrJob, 0.532).isRelevant).toBe(false);
    expect(scoreJobForQuery('quantitative modeling and risk management', hrJob, null).isRelevant).toBe(false);
    expect(scoreJobForQuery('medical research study management', designerJob, 0.543).isRelevant).toBe(false);
    expect(scoreJobForQuery('medical research study management', hrJob, 0.533).isRelevant).toBe(false);
    expect(scoreJobForQuery('medical research study management', clinicalJob, 0.677).isRelevant).toBe(true);
    expect(scoreJobForQuery('microcontroller driver developer', hrJob, 0.512).isRelevant).toBe(false);
    expect(scoreJobForQuery('microcontroller driver developer', fullStackJob, 0.544).isRelevant).toBe(false);
    expect(scoreJobForQuery('microcontroller driver developer', firmwareJob, 0.716).isRelevant).toBe(true);

    // 3b. Strong calibrated semantic relevance overrides missing DOMAIN_CONCEPT_MAP entries
    const sweFirmware = scoreJobForQuery('software engineering jobs', firmwareJob, 0.646);
    const sweFullStack = scoreJobForQuery('software engineering jobs', fullStackJob, 0.638);
    expect(sweFirmware.isRelevant).toBe(true);
    expect(sweFirmware.semanticScore).toBe(65);
    expect(sweFullStack.isRelevant).toBe(true);
    expect(sweFullStack.matchScore).toBeGreaterThan(sweFirmware.matchScore);
    expect(scoreJobForQuery('software engineering jobs', hrJob, 0.562).isRelevant).toBe(false);

    // 3c. In hybrid mode, weak semantic relevance blocks broad domain evidence (e.g. Quant Trader
    // sharing only Python with backend). Deterministic fallback behavior stays unchanged.
    const quantTraderJob = {
      title: 'Quantitative Trader',
      companyName: 'Jane Street',
      industry: 'Hedge Fund',
      description: 'Build and manage systematic trading strategies in live markets.',
      skillsRequired: ['Probability', 'statistics', 'Python', 'C++'],
      workMode: 'onsite',
      employmentType: 'full_time',
      location: 'New York',
      experienceMinYears: 0,
      experienceMaxYears: null,
    };
    const quantTraderBackendFrontend = scoreJobForQuery(
      'a backend engineer who also knows frontend engineering',
      quantTraderJob,
      0.574,
    );
    expect(quantTraderBackendFrontend.semanticScore).toBe(28);
    expect(quantTraderBackendFrontend.isRelevant).toBe(false);
    // Full Stack Developer with strong semantic support stays included
    expect(
      scoreJobForQuery(
        'a backend engineer who also knows frontend engineering',
        fullStackJob,
        0.662,
      ).isRelevant,
    ).toBe(true);
    // Deterministic fallback (no embeddings) still admits via explicit domain evidence
    expect(
      scoreJobForQuery(
        'a backend engineer who also knows frontend engineering',
        quantTraderJob,
        null,
      ).isRelevant,
    ).toBe(true);

    // 4. UI/UX design queries are NOT hijacked by frontend coding gate
    const uiUxDesign = scoreJobForQuery('UI UX visual design and prototyping', designerJob, 0.667);
    const uiUxDev = scoreJobForQuery('UI UX visual design and prototyping', fullStackJob, 0.533);
    expect(uiUxDesign.isRelevant).toBe(true);
    expect(uiUxDesign.semanticScore).toBeGreaterThan(65);
    expect(uiUxDev.isRelevant).toBe(false);
    expect(uiUxDesign.matchScore).toBeGreaterThan(uiUxDev.matchScore);

    // 5. Sparse candidate profiles are NOT rejected and do NOT invent skills, but get dampened confidence
    const completeCand: MatchableCandidate = {
      location: 'Bengaluru',
      summary: 'Experienced Full-Stack Software Engineer building scalable web applications, REST APIs, and distributed PostgreSQL backends.',
      skills: ['TypeScript', 'React', 'Node.js', 'Express', 'PostgreSQL', 'Docker'],
      experience: [
        { company: 'TechCo', title: 'Software Engineer', startDate: '2021-01', endDate: '2025-01', description: 'Built microservices and React dashboards in production.' },
      ],
      education: [{ institution: 'IIT Delhi', degree: 'B.Tech', fieldOfStudy: 'CS', startYear: '2017', endYear: '2021' }],
    };
    const sparseCand: MatchableCandidate = {
      location: 'Pune',
      summary: 'Software engineer interested in backend systems.',
      skills: [],
      experience: [],
      education: [],
    };
    expect(computeProfileCompleteness(completeCand).score).toBeGreaterThan(0.8);
    expect(computeProfileCompleteness(sparseCand).score).toBeLessThan(0.35);

    const completeScore = scoreCandidateForQuery('software engineering jobs', completeCand, [], 0.622);
    const sparseScore = scoreCandidateForQuery('software engineering jobs', sparseCand, [], 0.668);
    expect(completeScore.matchScore).toBeGreaterThan(sparseScore.matchScore);
    expect(sparseScore.matchScore).toBeGreaterThan(0);
    expect(sparseScore.matchedSkills).toEqual([]);
    expect(sparseScore.evidence.some((e) => /limited profile evidence/i.test(e))).toBe(true);

    // 6. Stale / non-ready embeddings stay deterministic with null rawCosineSimilarity
    const nonReady = scoreJobForQuery(
      'patent attorney jobs',
      { ...fullStackJob, embeddingStatus: 'pending' },
      0.9,
    );
    expect(nonReady.mode).toBe('deterministic');
    expect(nonReady.semanticScore).toBeNull();
    expect(nonReady.rawCosineSimilarity).toBeNull();
  });

  it('excludes negated skill/experience statements while retaining affirmative evidence', () => {
    const noFrontendCand: MatchableCandidate = {
      location: 'Hyderabad',
      summary: 'Backend engineer. No frontend experience.',
      skills: ['Python', 'PostgreSQL'],
      experience: [],
      education: [],
    };
    const noFrontendRes = scoreCandidateForQuery('frontend developer', noFrontendCand, [], null);
    expect(noFrontendRes.skillScore).toBe(0);
    expect(noFrontendRes.evidence.some((e) => /frontend/i.test(e))).toBe(false);

    const withoutReactCand: MatchableCandidate = {
      location: 'Pune',
      summary: 'Full-stack generalist without React experience.',
      skills: ['Node.js', 'PostgreSQL'],
      experience: [],
      education: [],
    };
    const withoutReactRes = scoreCandidateForQuery('React developer', withoutReactCand, [], null);
    expect(withoutReactRes.skillScore).toBe(0);
    expect(withoutReactRes.matchedSkills).toEqual([]);

    const notK8sCand: MatchableCandidate = {
      location: 'Bengaluru',
      summary: 'API developer; not familiar with Kubernetes.',
      skills: ['Node.js', 'Express'],
      experience: [],
      education: [],
    };
    const notK8sRes = scoreCandidateForQuery('Kubernetes engineer', notK8sCand, [], null);
    expect(notK8sRes.skillScore).toBe(0);
    expect(notK8sRes.matchedSkills).toEqual([]);

    const positiveCand: MatchableCandidate = {
      location: 'Chennai',
      summary: 'Built frontend applications using React.',
      skills: [],
      experience: [],
      education: [],
    };
    const positiveRes = scoreCandidateForQuery('frontend React developer', positiveCand, [], null);
    expect(positiveRes.skillScore).toBeGreaterThan(0);
    expect(positiveRes.matchedSkills).toEqual(expect.arrayContaining(['react']));
    expect(positiveRes.evidence.some((e) => /frontend/i.test(e))).toBe(true);

    const mixedClauseCand: MatchableCandidate = {
      location: 'Mumbai',
      summary: 'Strong backend skills; no frontend experience.',
      skills: ['Node.js', 'PostgreSQL'],
      experience: [],
      education: [],
    };
    const mixedRes = scoreCandidateForQuery(
      'backend engineer who also knows frontend engineering',
      mixedClauseCand,
      [],
      null,
    );
    expect(mixedRes.skillScore).toBe(50);
    expect(mixedRes.evidence.some((e) => /^Backend:/i.test(e))).toBe(true);
    expect(mixedRes.evidence.some((e) => /frontend/i.test(e))).toBe(false);
  });

  it('disambiguates clinical-trial GCP (Good Clinical Practice) from Google Cloud Platform', () => {
    const clinicalCand: MatchableCandidate = {
      location: 'Hyderabad',
      summary: 'Clinical Trial Coordinator managing oncology studies and regulatory documentation.',
      skills: ['GCP', 'IRB Compliance', 'EDC Systems', 'Patient Recruitment'],
      experience: [],
      education: [],
    };
    const cloudCand: MatchableCandidate = {
      location: 'Bengaluru',
      summary: 'Cloud Infrastructure Engineer managing production deployments.',
      skills: ['GCP', 'Kubernetes', 'Terraform', 'Docker'],
      experience: [],
      education: [],
    };
    const healthTechCand: MatchableCandidate = {
      location: 'Pune',
      summary: 'Healthcare technology engineer building clinical trial data pipelines.',
      skills: ['GCP', 'Kubernetes', 'Docker'],
      experience: [],
      education: [],
    };

    // Clinical profile receives no cloud or Google Cloud Platform skill credit
    const clinCloud = scoreCandidateForQuery('cloud infrastructure engineer', clinicalCand, [], null);
    expect(clinCloud.skillScore).toBe(0);
    expect(clinCloud.matchedSkills).toEqual([]);
    const clinGcp = scoreCandidateForQuery('Google Cloud Platform engineer', clinicalCand, [], null);
    expect(clinGcp.skillScore).toBe(0);
    expect(clinGcp.matchedSkills).toEqual([]);

    // Genuine cloud engineer retains cloud and GCP skill credit
    const cloudRes = scoreCandidateForQuery('cloud infrastructure engineer', cloudCand, [], null);
    expect(cloudRes.skillScore).toBe(100);
    expect(cloudRes.matchedSkills).toEqual(expect.arrayContaining(['GCP']));
    const cloudGcpRes = scoreCandidateForQuery('Google Cloud Platform engineer', cloudCand, [], null);
    expect(cloudGcpRes.skillScore).toBe(100);
    expect(cloudGcpRes.matchedSkills).toEqual(expect.arrayContaining(['GCP']));

    // Healthcare tech engineer with corroborating cloud skills retains cloud credit
    const htRes = scoreCandidateForQuery('cloud infrastructure engineer', healthTechCand, [], null);
    expect(htRes.skillScore).toBe(100);
    expect(htRes.matchedSkills).toEqual(expect.arrayContaining(['GCP']));
  });
});
