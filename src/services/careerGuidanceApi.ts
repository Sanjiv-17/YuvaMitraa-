import { Course, Job, UserProfile } from '../types';
import {
  CareerInterviewQuestion,
  CareerPathRecommendation,
  CareerProfileAnalysis,
  EvaluatedInternshipMatch,
  InternshipEligibilityStatus,
  SelectedCareerPlan,
} from '../types/careerGuidance';
import { auth } from './firebase';

async function buildAuthHeaders(forceRefresh: boolean = false): Promise<Record<string, string>> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  try {
    if (auth.currentUser) {
      const idToken = await auth.currentUser.getIdToken(forceRefresh);
      if (idToken) {
        headers.Authorization = `Bearer ${idToken}`;
        return headers;
      }
    }
  } catch {
    // Fall back to stored backend session token
  }
  const saved = typeof localStorage !== 'undefined' ? localStorage.getItem('ym_auth_token') : null;
  if (saved) {
    headers.Authorization = `Bearer ${saved}`;
  }
  return headers;
}

async function postCareerGuidance<T>(
  url: string,
  body: Record<string, any>,
  fallbackError: string,
  timeoutMs: number = 60000
): Promise<T> {
  const send = async (forceRefresh: boolean): Promise<Response> => {
    const headers = await buildAuthHeaders(forceRefresh);
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : undefined;
    try {
      return await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        ...(controller ? { signal: controller.signal } : {}),
      });
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        throw new Error('The request timed out. Please try again.');
      }
      throw err;
    } finally {
      if (timer) clearTimeout(timer);
    }
  };

  let res = await send(false);
  if (res.status === 401 && auth.currentUser) {
    res = await send(true);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || fallbackError);
  }
  return data as T;
}

/**
 * Deterministic fingerprint of student profile fields that affect career recommendations.
 * Any change to education, skills, interests, projects, goals, or course completions updates this signature.
 */
export function computeCareerGuidanceProfileSignature(user: UserProfile): string {
  const skills = (user.skills || []).map((s) => s.trim().toLowerCase()).filter(Boolean).sort();
  const nonTech = (user.nonTechnicalSkills || []).map((s) => s.trim().toLowerCase()).filter(Boolean).sort();
  const interests = (user.interests || []).map((s) => s.trim().toLowerCase()).filter(Boolean).sort();
  const roles = (user.preferredRoles || []).map((s) => s.trim().toLowerCase()).filter(Boolean).sort();
  const projects = (user.projects || [])
    .map((p) => `${(p.title || '').trim().toLowerCase()}:${(p.technologies || []).join(',').toLowerCase()}`)
    .sort();
  const completedCourses = (user.enrolledCourses || [])
    .map((c) => `${c.courseId}:${c.completedModuleIds?.length || 0}:${c.passed ? 1 : 0}`)
    .sort();

  return [
    (user.education || '').trim().toLowerCase(),
    (user.course || '').trim().toLowerCase(),
    (user.branch || '').trim().toLowerCase(),
    (user.studyYear || '').trim().toLowerCase(),
    (user.graduationYear || '').trim().toLowerCase(),
    (user.preferredDomain || '').trim().toLowerCase(),
    (user.careerGoals || '').trim().toLowerCase(),
    (user.preferredLocation || user.location || '').trim().toLowerCase(),
    skills.join(','),
    nonTech.join(','),
    interests.join(','),
    roles.join(','),
    projects.join('|'),
    completedCourses.join('|'),
    user.resumeFileName ? `r:${user.resumeFileName.toLowerCase()}` : '',
  ].join('::');
}

export function buildSanitizedGuidanceProfilePayload(user: UserProfile, courses: Course[]) {
  const enrolledTitles = (user.enrolledCourses || [])
    .map((ec) => {
      const match = courses.find((c) => c.id === ec.courseId);
      if (!match) return null;
      return `${match.title} (${ec.completedModuleIds?.length || 0}/${match.modules?.length || 1} modules${ec.passed ? ', completed' : ''})`;
    })
    .filter((v): v is string => Boolean(v));

  return {
    education: user.education || '',
    course: user.course || '',
    branch: user.branch || '',
    institution: user.college || user.institution || '',
    studyYear: user.studyYear || '',
    graduationYear: user.graduationYear || '',
    cgpa: user.cgpa || '',
    location: user.preferredLocation || user.location || 'India',
    workModePreference: user.workModePreference || 'Any',
    skills: (user.skills || []).slice(0, 40),
    nonTechnicalSkills: (user.nonTechnicalSkills || []).slice(0, 20),
    interests: (user.interests || []).slice(0, 25),
    preferredRoles: (user.preferredRoles || []).slice(0, 12),
    preferredDomain: user.preferredDomain || '',
    careerGoals: user.careerGoals || '',
    projects: (user.projects || []).slice(0, 12).map((p) => ({
      title: p.title || '',
      description: (p.description || '').slice(0, 300),
      technologies: (p.technologies || []).slice(0, 10),
    })),
    resumeSummary: (user.resumeText || '').slice(0, 2200),
    enrolledCourses: enrolledTitles.slice(0, 15),
  };
}

export async function analyzeStudentCareerProfileApi(
  user: UserProfile,
  courses: Course[],
  language: string = 'English'
): Promise<CareerProfileAnalysis> {
  return postCareerGuidance<CareerProfileAnalysis>(
    '/api/career-guidance/analyze',
    {
      profile: buildSanitizedGuidanceProfilePayload(user, courses),
      language,
    },
    'Could not analyze your career profile right now.'
  );
}

export async function generateSelectedCareerPlanApi(
  user: UserProfile,
  selectedCareer: CareerPathRecommendation,
  courses: Course[],
  language: string = 'English'
): Promise<SelectedCareerPlan> {
  return postCareerGuidance<SelectedCareerPlan>(
    '/api/career-guidance/career-plan',
    {
      profile: buildSanitizedGuidanceProfilePayload(user, courses),
      selectedCareer: {
        id: selectedCareer.id,
        title: selectedCareer.title,
        domain: selectedCareer.domain,
        matchedSkills: selectedCareer.matchedSkills,
        missingSkills: selectedCareer.missingSkills,
        typicalRoles: selectedCareer.typicalRoles,
      },
      catalogCourses: courses.map((c) => ({
        id: c.id,
        title: c.title,
        category: c.category,
        level: c.level,
        durationHours: c.durationHours,
        skillsTaught: (c.modules || []).map((m) => m.title).slice(0, 8),
        description: (c.description || '').slice(0, 220),
      })),
      language,
    },
    'Could not generate your personalized career plan.'
  );
}

export async function generateCareerInterviewQuestionsApi(
  user: UserProfile,
  selectedCareerTitle: string,
  courses: Course[],
  category: 'All' | 'Technical' | 'Project Deep-Dive' | 'Behavioral' = 'All',
  difficulty: 'Beginner' | 'Intermediate' | 'Advanced' = 'Intermediate'
): Promise<CareerInterviewQuestion[]> {
  const data = await postCareerGuidance<{ questions?: CareerInterviewQuestion[] }>(
    '/api/career-guidance/interview-prep',
    {
      profile: buildSanitizedGuidanceProfilePayload(user, courses),
      careerTitle: selectedCareerTitle,
      category,
      difficulty,
    },
    'Could not generate tailored interview questions.'
  );
  return Array.isArray(data?.questions) ? data.questions : [];
}

function normalizeText(value: string): string {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9+#.\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenMatch(haystack: string, needle: string): boolean {
  const cleanNeedle = normalizeText(needle);
  if (!cleanNeedle || !haystack) return false;
  if (cleanNeedle.length <= 2) {
    const escaped = cleanNeedle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(?:^|\\s)${escaped}(?:\\s|$)`, 'i').test(haystack);
  }
  return haystack.includes(cleanNeedle);
}

/**
 * Honestly evaluates ONLY real verified live internships/opportunities against the student's actual
 * education, skills, interests, projects, and selected career path.
 * Never claims a student is eligible without checking stated requirements.
 */
export function evaluateInternshipsForCareer(
  user: UserProfile,
  jobs: Job[],
  selectedCareer: CareerPathRecommendation | null
): EvaluatedInternshipMatch[] {
  const verifiedPool = (jobs || []).filter(
    (j) => j && j.title && j.company && (j.isVerified || j.verificationStatus === 'approved')
  );
  if (verifiedPool.length === 0) return [];

  const studentSkillSet = [
    ...(user.skills || []),
    ...(user.nonTechnicalSkills || []),
    ...((user.projects || []).flatMap((p) => p.technologies || [])),
  ]
    .map((s) => s.trim())
    .filter(Boolean);

  const studentSkillCorpus = normalizeText(
    `${studentSkillSet.join(' ')} ${user.resumeText || ''} ${(user.projects || []).map((p) => `${p.title} ${p.description}`).join(' ')}`
  );

  const studentEduCorpus = normalizeText(
    `${user.education || ''} ${user.course || ''} ${user.branch || ''} ${user.studyYear || ''} ${user.graduationYear || ''}`
  );

  const studentInterestTokens = [
    ...(user.interests || []),
    ...(user.preferredRoles || []),
    user.preferredDomain || '',
    selectedCareer?.title || '',
    selectedCareer?.domain || '',
    ...(selectedCareer?.typicalRoles || []),
  ]
    .join(' ')
    .toLowerCase()
    .split(/[^a-z0-9+#]+/)
    .filter((tok) => tok.length >= 3);

  const careerSkillTerms = selectedCareer
    ? [
        ...selectedCareer.matchedSkills,
        ...selectedCareer.missingSkills.map((m) => m.skill),
        selectedCareer.title,
        selectedCareer.domain,
      ]
    : [];

  const evaluated: EvaluatedInternshipMatch[] = [];

  for (const job of verifiedPool) {
    const reqSkills = Array.isArray(job.requiredSkills) ? job.requiredSkills.filter(Boolean) : [];
    const jobText = normalizeText(
      `${job.title} ${job.category || ''} ${job.description || ''} ${reqSkills.join(' ')} ${job.eligibility || ''}`
    );

    const matchedSkills: string[] = [];
    const missingSkills: string[] = [];
    for (const sk of reqSkills) {
      if (tokenMatch(studentSkillCorpus, sk)) {
        matchedSkills.push(sk);
      } else {
        missingSkills.push(sk);
      }
    }

    // Check relevance to selected career + student interests
    let careerHits = 0;
    for (const term of careerSkillTerms) {
      if (tokenMatch(jobText, term)) careerHits += 1;
    }
    let interestHits = 0;
    const uniqueInterests = Array.from(new Set(studentInterestTokens));
    for (const tok of uniqueInterests) {
      if (jobText.includes(tok)) interestHits += 1;
    }

    const relevanceScore =
      (job.type === 'internship' ? 15 : 5) +
      matchedSkills.length * 14 +
      careerHits * 12 +
      Math.min(interestHits, 5) * 6;

    // Check ACTUAL stated eligibility text honestly
    const rawEligibility = (job.eligibility || '').trim();
    const eligLower = rawEligibility.toLowerCase();

    let educationCheckNote = 'No specific degree restriction listed in the posting; review official requirements before applying.';
    let meetsStatedEducation: 'confirmed' | 'unconfirmed' | 'mismatch' = 'confirmed';

    const requiresSpecificDegree: Array<{ label: string; patterns: string[]; studentPatterns: string[] }> = [
      {
        label: 'B.Tech / B.E. / Computer Science / Engineering',
        patterns: ['b.tech', 'btech', 'b.e.', 'engineering', 'computer science', 'cse', 'it student'],
        studentPatterns: ['b.tech', 'btech', 'b.e', 'be ', 'engineering', 'computer', 'cse', 'it', 'mca', 'bca', 'b.sc', 'bsc'],
      },
      {
        label: 'MBA / Commerce / Finance / B.Com',
        patterns: ['mba', 'b.com', 'bcom', 'chartered accountant', 'commerce', 'ca inter'],
        studentPatterns: ['mba', 'b.com', 'bcom', 'bba', 'commerce', 'finance', 'accounting', 'ca'],
      },
      {
        label: 'Prior work experience (2+ years)',
        patterns: ['2+ years', '3+ years', '5+ years', 'senior', 'mid-senior', 'experienced only'],
        studentPatterns: ['2 year', '3 year', '4 year', '5 year', 'experienced'],
      },
    ];

    if (rawEligibility) {
      let matchedRule = false;
      for (const rule of requiresSpecificDegree) {
        if (rule.patterns.some((p) => eligLower.includes(p))) {
          matchedRule = true;
          if (!studentEduCorpus) {
            meetsStatedEducation = 'unconfirmed';
            educationCheckNote = `Posting mentions "${rawEligibility}", but your education details are not filled in yet.`;
          } else {
            const studentMatches = rule.studentPatterns.some((sp) => studentEduCorpus.includes(sp));
            if (studentMatches) {
              meetsStatedEducation = 'confirmed';
              educationCheckNote = `Your education profile (${user.course || user.education || user.branch}) aligns with stated requirement: "${rawEligibility}".`;
            } else {
              meetsStatedEducation = 'mismatch';
              educationCheckNote = `Posting specifies "${rawEligibility}", which differs from your profile (${user.course || user.education || 'not matching'}). Verify eligibility on the official listing before applying.`;
            }
          }
          break;
        }
      }

      if (!matchedRule) {
        // Check explicit graduation year / final-year restriction
        if (eligLower.includes('final year') || eligLower.includes('graduat')) {
          if (user.studyYear || user.graduationYear) {
            meetsStatedEducation = 'unconfirmed';
            educationCheckNote = `Posting states "${rawEligibility}". Confirm your study year (${user.studyYear || user.graduationYear}) satisfies the exact deadline criteria.`;
          } else {
            meetsStatedEducation = 'unconfirmed';
            educationCheckNote = `Posting states "${rawEligibility}". Add your graduation year in My Profile to verify eligibility.`;
          }
        } else if (
          eligLower.includes('any graduate') ||
          eligLower.includes('open to') ||
          eligLower.includes('students') ||
          eligLower.includes('fresher')
        ) {
          meetsStatedEducation = 'confirmed';
          educationCheckNote = `Stated requirement: "${rawEligibility}".`;
        } else {
          meetsStatedEducation = 'unconfirmed';
          educationCheckNote = `Stated requirement: "${rawEligibility}". Review full posting criteria before applying.`;
        }
      }
    }

    // Check experience requirement in title/description even if eligibility is blank
    const titleLower = job.title.toLowerCase();
    if (
      (titleLower.includes('senior') || titleLower.includes('lead') || titleLower.includes('staff')) &&
      user.role === 'student'
    ) {
      meetsStatedEducation = 'mismatch';
      educationCheckNote = `Role title indicates an experienced position ("${job.title}"); verify whether fresher/student applicants are accepted.`;
    }

    // Determine honest eligibility status
    let eligibilityStatus: InternshipEligibilityStatus;
    let eligibilityExplanation: string;

    const totalReq = reqSkills.length;
    const matchRatio = totalReq > 0 ? matchedSkills.length / totalReq : 0;

    if (meetsStatedEducation === 'mismatch') {
      eligibilityStatus = 'Check Requirements';
      eligibilityExplanation = educationCheckNote;
    } else if (meetsStatedEducation === 'unconfirmed') {
      eligibilityStatus = 'Requirements Not Confirmed';
      eligibilityExplanation = educationCheckNote;
    } else if (totalReq === 0) {
      eligibilityStatus = 'Requirements Not Confirmed';
      eligibilityExplanation =
        'This verified posting did not publish a structured skill checklist. Review the full job description and official apply page before applying.';
    } else if (matchRatio >= 0.6 && matchedSkills.length >= 2) {
      eligibilityStatus = 'Eligible — Strong Match';
      eligibilityExplanation = `You match ${matchedSkills.length} of ${totalReq} listed skills (${matchedSkills.slice(0, 4).join(', ')}). ${educationCheckNote}`;
    } else if (matchedSkills.length >= 1) {
      eligibilityStatus = 'Eligible — Build Missing Skills';
      eligibilityExplanation = `You already have ${matchedSkills.slice(0, 3).join(', ')}, and building ${missingSkills.slice(0, 3).join(', ')} will strengthen your application. ${educationCheckNote}`;
    } else {
      eligibilityStatus = 'Check Requirements';
      eligibilityExplanation = `None of the listed required skills (${reqSkills.slice(0, 4).join(', ')}) currently appear in your profile. Build these skills first or update your profile if you already know them.`;
    }

    // Build clear, factual match explanation
    const reasonParts: string[] = [];
    if (selectedCareer && careerHits > 0) {
      reasonParts.push(`Aligns with your selected "${selectedCareer.title}" track`);
    }
    if (matchedSkills.length > 0) {
      reasonParts.push(`matches your skills in ${matchedSkills.slice(0, 3).join(', ')}`);
    }
    if (interestHits > 0) {
      reasonParts.push('connects with your stated career interests');
    }
    if (reasonParts.length === 0) {
      reasonParts.push(`Verified ${job.type} listing in ${job.category || 'General'} from ${job.opportunitySource}`);
    }

    evaluated.push({
      job,
      eligibilityStatus,
      eligibilityExplanation,
      matchReason: `${reasonParts.join(' and ')}.`,
      matchedSkills,
      missingSkills,
      educationCheckNote,
      careerAlignmentScore: relevanceScore,
    });
  }

  return evaluated
    .sort((a, b) => {
      // Prioritize internships & higher relevance
      const aIsInt = a.job.type === 'internship' ? 1 : 0;
      const bIsInt = b.job.type === 'internship' ? 1 : 0;
      if (b.careerAlignmentScore !== a.careerAlignmentScore) {
        return b.careerAlignmentScore - a.careerAlignmentScore;
      }
      return bIsInt - aIsInt;
    })
    .slice(0, 10);
}
