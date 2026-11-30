import { Job, UserProfile, EligibilityResult } from '../types';
import { auth } from './firebase';

const inflightGetRequests = new Map<string, Promise<any>>();

async function getAiAuthHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  try {
    if (auth.currentUser) {
      const idToken = await auth.currentUser.getIdToken();
      if (idToken) {
        headers['Authorization'] = `Bearer ${idToken}`;
        return headers;
      }
    }
  } catch {
    // Fallback to stored session token
  }
  try {
    const storedToken = localStorage.getItem('ym_auth_token');
    if (storedToken) {
      headers['Authorization'] = `Bearer ${storedToken}`;
    }
  } catch {
    // ignore storage errors
  }
  return headers;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs: number = 15000
): Promise<Response> {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : undefined;
  try {
    return await fetch(url, {
      ...init,
      ...(controller ? { signal: controller.signal } : {}),
    });
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      const timeoutErr: any = new Error('The request timed out due to a slow network connection. Please try again.');
      timeoutErr.code = 'auth/network-request-failed';
      throw timeoutErr;
    }
    const netErr: any = new Error('Network connection unavailable. Please check your internet and try again.');
    netErr.code = 'auth/network-request-failed';
    throw netErr;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function deduplicatedGet<T>(key: string, fetcher: () => Promise<T>): Promise<T> {
  const existing = inflightGetRequests.get(key);
  if (existing) return existing as Promise<T>;
  const p = fetcher().finally(() => {
    if (inflightGetRequests.get(key) === p) {
      inflightGetRequests.delete(key);
    }
  });
  inflightGetRequests.set(key, p);
  return p;
}

export interface EligibilityOpportunityInput {
  id: string;
  title: string;
  company: string;
  requirements: string;
  eligibility: string;
}

export interface EligibilityCourseInput {
  id: string;
  title: string;
  skillsCovered: string[];
}

export async function checkEligibility(
  opportunity: EligibilityOpportunityInput,
  candidate: UserProfile,
  courses: EligibilityCourseInput[]
): Promise<EligibilityResult> {
  const headers = await getAiAuthHeaders();
  const educationSummary = [candidate.education, candidate.course, candidate.branch]
    .map((v) => String(v || '').trim())
    .filter(Boolean)
    .join(' - ');

  const profilePayload = {
    skills: Array.from(
      new Set([
        ...(candidate.skills || []),
        ...(candidate.nonTechnicalSkills || []),
      ])
    ).filter(Boolean),
    education: educationSummary,
    interests: (candidate.interests || []).filter(Boolean),
  };

  const res = await fetchWithTimeout(
    '/api/ai/eligibility',
    {
      method: 'POST',
      headers,
      body: JSON.stringify({
        opportunity,
        profile: profilePayload,
        courses,
      }),
    },
    55000
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || 'Failed to evaluate eligibility with AI');
  }
  return {
    matchPercentage:
      typeof data?.matchPercentage === 'number'
        ? Math.max(0, Math.min(100, Math.round(data.matchPercentage)))
        : 0,
    matchingSkills: Array.isArray(data?.matchingSkills) ? data.matchingSkills : [],
    skillGaps: Array.isArray(data?.skillGaps) ? data.skillGaps : [],
    recommendedCourseIds: Array.isArray(data?.recommendedCourseIds)
      ? data.recommendedCourseIds
      : [],
  };
}

export interface VerifiedOpportunityCard {
  id: string;
  title: string;
  company: string;
  location: string;
  stipend?: string;
  eligibility?: string;
  applyUrl?: string;
  source?: string;
  type?: string;
  skills?: string[];
}

export interface RecommendedCourseCard {
  id: string;
  title: string;
  category?: string;
  level?: string;
  durationHours?: number;
}

export interface AIChatResponse {
  reply: string;
  suggestedQuestions?: string[];
  language?: string;
  opportunities?: VerifiedOpportunityCard[];
  recommendedCourses?: RecommendedCourseCard[];
  relatedOpportunities?: string[];
  liveOpportunitiesCount?: number;
}

export type MentorFocusMode = 'guidance' | 'resume' | 'interview' | 'communication' | 'career-path';
export type MentorDifficulty = 'Beginner' | 'Intermediate' | 'Advanced';
export type MentorLanguage = 'English' | 'Kannada' | 'Hindi' | 'Tamil' | 'Telugu' | 'Marathi';

export interface AskStudyAssistantOptions {
  difficulty?: MentorDifficulty;
  availableCourses?: RecommendedCourseCard[];
  selectedOpportunity?: {
    id?: string;
    title: string;
    company?: string;
    location?: string;
    stipend?: string;
    eligibility?: string;
    requiredSkills?: string[];
    description?: string;
  } | null;
  attachedResumeText?: string;
  attachedResumeFileName?: string;
}

export async function askStudyAssistantDetailed(
  message: string,
  history: { sender: string; text: string }[],
  language: string,
  userContext: Partial<UserProfile> & { resumeExcerpt?: string },
  focusMode: MentorFocusMode = 'guidance',
  options?: AskStudyAssistantOptions
): Promise<AIChatResponse> {
  const headers = await getAiAuthHeaders();
  const res = await fetchWithTimeout(
    '/api/ai/chat',
    {
      method: 'POST',
      headers,
      body: JSON.stringify({
        message,
        history,
        language,
        userContext,
        focusMode,
        difficulty: options?.difficulty,
        availableCourses: options?.availableCourses,
        selectedOpportunity: options?.selectedOpportunity,
        attachedResumeText: options?.attachedResumeText,
        attachedResumeFileName: options?.attachedResumeFileName,
      }),
    },
    55000
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || 'AI mentor request failed. Please try again.');
  }
  return data;
}

export async function askStudyAssistant(
  message: string,
  history: { sender: string; text: string }[],
  language: string,
  userContext: Partial<UserProfile>
): Promise<string> {
  const result = await askStudyAssistantDetailed(message, history, language, userContext);
  return result.reply;
}

export async function requestTtsAudio(text: string, language: string = 'English'): Promise<{ audioBase64?: string; useClientSynthesis?: boolean; format?: string }> {
  try {
    const headers = await getAiAuthHeaders();
    const res = await fetchWithTimeout(
      '/api/ai/tts',
      {
        method: 'POST',
        headers,
        body: JSON.stringify({ text, language }),
      },
      35000
    );
    if (!res.ok) return { useClientSynthesis: true };
    return await res.json();
  } catch {
    return { useClientSynthesis: true };
  }
}

export async function transcribeAudioApi(audioBase64: string, mimeType: string = 'audio/webm', language: string = 'English'): Promise<string> {
  const headers = await getAiAuthHeaders();
  const res = await fetchWithTimeout(
    '/api/ai/transcribe',
    {
      method: 'POST',
      headers,
      body: JSON.stringify({ audioBase64, mimeType, language }),
    },
    35000
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || 'Audio transcription failed');
  }
  return data.text || '';
}

export async function reviewResumeWithATS(
  resumeText: string,
  targetRole: string,
  selectedJob?: {
    id?: string;
    title: string;
    company?: string;
    location?: string;
    requiredSkills?: string[];
    eligibility?: string;
    description?: string;
  } | null
) {
  const headers = await getAiAuthHeaders();
  const res = await fetchWithTimeout(
    '/api/ai/resume-review',
    {
      method: 'POST',
      headers,
      body: JSON.stringify({ resumeText, targetRole, selectedJob: selectedJob || null }),
    },
    55000
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || 'ATS resume analysis failed');
  }
  return data;
}

export async function generateResumeFromProfile(userProfile: any, targetRole: string = 'Software Intern') {
  const headers = await getAiAuthHeaders();
  const res = await fetchWithTimeout(
    '/api/ai/resume-generate',
    {
      method: 'POST',
      headers,
      body: JSON.stringify({ userProfile, targetRole }),
    },
    55000
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || 'Failed to generate resume with AI');
  }
  return data;
}

export async function enhanceResumeBullet(bulletPoint: string, targetRole: string = 'Software Intern') {
  const headers = await getAiAuthHeaders();
  const res = await fetchWithTimeout(
    '/api/ai/resume-enhance',
    {
      method: 'POST',
      headers,
      body: JSON.stringify({ bulletPoint, targetRole }),
    },
    55000
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || 'Failed to enhance bullet point');
  }
  return data;
}

export async function practiceMockInterview(
  role: string,
  question: string,
  answer: string,
  stage: string,
  language: string = 'English',
  difficulty: MentorDifficulty = 'Intermediate',
  userContext?: Partial<UserProfile>
) {
  const headers = await getAiAuthHeaders();
  const res = await fetchWithTimeout(
    '/api/ai/mock-interview',
    {
      method: 'POST',
      headers,
      body: JSON.stringify({ role, question, answer, stage, language, difficulty, userContext }),
    },
    55000
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || 'Mock interview evaluation failed');
  }
  return data;
}

export async function generateInterviewQuestion(
  role: string,
  stage: string,
  questionNumber: number = 1,
  language: string = 'English',
  difficulty: MentorDifficulty = 'Intermediate',
  userContext?: Partial<UserProfile>
) {
  const headers = await getAiAuthHeaders();
  const res = await fetchWithTimeout(
    '/api/ai/interview-question',
    {
      method: 'POST',
      headers,
      body: JSON.stringify({ role, stage, questionNumber, language, difficulty, userContext }),
    },
    55000
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || 'Failed to generate interview question');
  }
  return data;
}

export async function generateCareerRoadmap(
  careerGoal: string,
  currentLevel: string,
  language: string = 'English',
  userContext?: Partial<UserProfile>,
  availableCourses?: Array<{ id?: string; title: string }>
) {
  const headers = await getAiAuthHeaders();
  const res = await fetchWithTimeout(
    '/api/ai/roadmap',
    {
      method: 'POST',
      headers,
      body: JSON.stringify({ careerGoal, currentLevel, language, userContext, availableCourses }),
    },
    55000
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || 'Failed to generate career roadmap');
  }
  return data;
}

export async function generatePersonalizedLearningPlan(
  targetSkillOrRole: string,
  weeklyHours: number = 10,
  language: string = 'English',
  userSkills: string[] = [],
  availableCourses?: Array<{ id?: string; title: string }>,
  userContext?: Partial<UserProfile>
) {
  const headers = await getAiAuthHeaders();
  const res = await fetchWithTimeout(
    '/api/ai/learning-plan',
    {
      method: 'POST',
      headers,
      body: JSON.stringify({
        targetSkillOrRole,
        weeklyHours,
        language,
        userSkills,
        availableCourses,
        userContext,
      }),
    },
    55000
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || 'Failed to generate learning plan');
  }
  return data;
}

export async function fetchPersonalizedRecommendations(studentProfile: any) {
  const headers = await getAiAuthHeaders();
  const res = await fetchWithTimeout(
    '/api/external/recommendations',
    {
      method: 'POST',
      headers,
      body: JSON.stringify({ studentProfile }),
    },
    30000
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || 'Recommendations request failed');
  }
  return data.recommendations || [];
}

export async function translateText(text: string, targetLanguage: string): Promise<string> {
  if (!text || targetLanguage === 'English') return text;
  const headers = await getAiAuthHeaders();
  const res = await fetchWithTimeout(
    '/api/ai/translate',
    {
      method: 'POST',
      headers,
      body: JSON.stringify({ text, targetLanguage }),
    },
    45000
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || 'Translation failed');
  }
  return data.translatedText || text;
}

// ------------------------------------------
// AUTHENTICATION & SECURITY CLIENT SERVICES
// ------------------------------------------

export async function loginApi(identifier: string, password: string, rememberMe: boolean = false) {
  const res = await fetchWithTimeout('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier, password, rememberMe }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err: any = new Error(data.error || 'Failed to authenticate');
    if (data.code) err.code = data.code;
    throw err;
  }
  return data;
}

export async function loginOtpInitApi(identifier: string) {
  const res = await fetch('/api/auth/login-otp-init', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Failed to send login OTP');
  }
  return data;
}

export async function verifyLoginOtpApi(identifier: string, otp: string, rememberMe: boolean = false) {
  const res = await fetch('/api/auth/login-otp-verify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier, otp, rememberMe }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Invalid or expired OTP');
  }
  return data;
}

export async function registerDirectApi(payload: {
  name: string;
  email: string;
  password: string;
  confirmPassword?: string;
  role?: 'student' | 'recruiter' | 'experienced';
  currentRole?: string;
  yearsOfExperience?: string;
  college?: string;
  institution?: string;
  companyName?: string;
  cinOrRegistrationNumber?: string;
  course?: string;
  location?: string;
  firebaseUid?: string;
  idToken?: string;
}) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (payload.idToken) headers['Authorization'] = `Bearer ${payload.idToken}`;
  const res = await fetchWithTimeout('/api/auth/register', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err: any = new Error(data.error || 'Registration failed');
    if (data.code) err.code = data.code;
    throw err;
  }
  return data;
}

export async function sendPasswordResetLinkApi(email: string) {
  const res = await fetch('/api/auth/send-password-reset-link', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Failed to dispatch password reset link');
  }
  return data;
}

export async function registerInitApi(payload: {
  name: string;
  email: string;
  mobile: string;
  password: string;
  role: 'student' | 'recruiter' | 'experienced';
  college?: string;
  course?: string;
  studyYear?: string;
  companyName?: string;
  designation?: string;
  currentRole?: string;
  yearsOfExperience?: string;
}) {
  const res = await fetch('/api/auth/register-init', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Registration failed');
  }
  return data;
}

export async function verifyRegistrationOtpApi(identifier: string, otp: string) {
  const res = await fetch('/api/auth/verify-registration-otp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier, otp }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Invalid OTP code');
  }
  return data;
}

export async function resendOtpApi(identifier: string) {
  const res = await fetch('/api/auth/resend-otp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Failed to resend OTP');
  }
  return data;
}

export async function forgotPasswordInitApi(identifier: string) {
  const res = await fetch('/api/auth/forgot-password-init', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Failed to initiate password reset');
  }
  return data;
}

export async function resetPasswordApi(identifier: string, otp: string, newPassword: string) {
  const res = await fetch('/api/auth/reset-password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier, otp, newPassword }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Failed to reset password');
  }
  return data;
}

// ==========================================
// UNIFIED OTP & REGISTRATION CLIENT APIS
// ==========================================

export async function sendOtpApi(identifier: string, type: 'email' | 'mobile') {
  const res = await fetch('/api/auth/otp/send', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier, type }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Failed to send OTP');
  }
  return data;
}

export async function verifyOtpApi(
  identifier: string, 
  otp: string, 
  type: 'email' | 'mobile', 
  rememberMe: boolean = true
) {
  const res = await fetch('/api/auth/otp/verify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier, otp, type, rememberMe }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Failed to verify OTP');
  }
  return data;
}

export async function resendOtpNewApi(identifier: string, type: 'email' | 'mobile') {
  const res = await fetch('/api/auth/otp/resend', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier, type }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Failed to resend OTP');
  }
  return data;
}

export interface RegisterCompleteData {
  registrationToken: string;
  firebaseUid?: string;
  name: string;
  email: string;
  phone: string;
  educationLevel: string;
  skills: string[];
  interests: string[];
  role?: 'student' | 'recruiter';
  college?: string;
  course?: string;
  age?: number;
  location?: string;
  preferredRoles?: string[];
}

export async function completeRegistrationApi(payload: RegisterCompleteData) {
  const res = await fetch('/api/auth/otp/register-complete', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Failed to complete registration');
  }
  return data;
}

export async function updateProfileApi(
  token: string,
  profile: Partial<UserProfile> & { markProfileUpdated?: boolean }
) {
  const res = await fetch('/api/user/profile', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(profile),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Failed to update profile');
  }
  return data;
}


export async function firebaseLoginApi(payload: {
  firebaseUid: string;
  idToken?: string;
  oauthAccessToken?: string;
  phoneNumber?: string;
  email?: string;
  name?: string;
  role?: string;
  photoUrl?: string;
  currentRole?: string;
  yearsOfExperience?: string;
  companyName?: string;
  cinOrRegistrationNumber?: string;
  rememberMe?: boolean;
}) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (payload.idToken) headers['Authorization'] = `Bearer ${payload.idToken}`;

  const res = await fetchWithTimeout('/api/auth/firebase-login', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err: any = new Error(data.error || 'Failed to authenticate Firebase session');
    if (data.code) err.code = data.code;
    throw err;
  }
  return data;
}

export async function verifyAdminClaimApi(idToken: string) {
  const res = await fetch('/api/auth/admin-verify', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({ idToken }),
  });
  const data = await res.json();
  if (!res.ok) {
    const err: any = new Error(data.error || 'Unauthorized admin access');
    if (data.code) err.code = data.code;
    throw err;
  }
  return data;
}

export async function googleSignInApi(oauthAccessToken: string, email: string, name?: string, photoUrl?: string) {
  const res = await fetch('/api/auth/google', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ oauthAccessToken, email, name, photoUrl }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Google Sign-In failed');
  }
  return data;
}

export async function fetchCurrentUserApi(token: string) {
  return deduplicatedGet(`auth-me:${token.slice(0, 12)}`, async () => {
    const res = await fetchWithTimeout('/api/auth/me', {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    }, 10000);
    if (!res.ok) {
      throw new Error('Session invalid');
    }
    return await res.json();
  });
}

export async function logoutApi(token: string) {
  try {
    await fetch('/api/auth/logout', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });
  } catch (err) {
    // ignore
  }
}

export async function logoutAllApi(token: string) {
  const res = await fetch('/api/auth/logout-all', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` }
  });
  if (!res.ok) throw new Error('Failed to logout from all devices');
  return await res.json();
}

export async function deleteAccountApi(token: string) {
  const res = await fetch('/api/user/account', {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` }
  });
  if (!res.ok) throw new Error('Failed to delete account');
  return await res.json();
}

export async function uploadProfilePhotoApi(token: string, photoDataUrl: string) {
  const res = await fetch('/api/user/profile-photo', {
    method: 'POST',
    headers: { 
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}` 
    },
    body: JSON.stringify({ photoDataUrl })
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to update photo');
  return data;
}

export interface ResumeUploadSyncPayload {
  resumeFileName?: string;
  resumeText?: string;
  resumeUpdatedAt?: string;
}

export async function uploadResumeApi(
  token: string,
  fileNameOrPayload: string | ResumeUploadSyncPayload,
  resumeText?: string
) {
  const payload: ResumeUploadSyncPayload =
    typeof fileNameOrPayload === 'string'
      ? { resumeFileName: fileNameOrPayload, resumeText: resumeText ?? '' }
      : fileNameOrPayload;

  const res = await fetch('/api/user/resume-upload', {
    method: 'POST',
    headers: { 
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}` 
    },
    body: JSON.stringify(payload)
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to upload resume');
  return data;
}

export async function changePasswordApi(token: string, currentPassword: string, newPassword: string) {
  const res = await fetch('/api/user/change-password', {
    method: 'POST',
    headers: { 
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}` 
    },
    body: JSON.stringify({ currentPassword, newPassword })
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to update password');
  return data;
}

export async function reportJobApi(payload: { jobId: string; jobTitle: string; company: string; reason: string; details?: string; userEmail?: string }) {
  const res = await fetch('/api/jobs/report', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to report job');
  return data;
}

// Admin APIs
export async function fetchAdminStatsApi(token: string) {
  const res = await fetch('/api/admin/stats', {
    headers: { Authorization: `Bearer ${token}` }
  });
  if (!res.ok) throw new Error('Failed to load admin stats');
  return await res.json();
}

export async function fetchAdminUsersApi(token: string) {
  const res = await fetch('/api/admin/users', {
    headers: { Authorization: `Bearer ${token}` }
  });
  if (!res.ok) throw new Error('Failed to load users');
  return await res.json();
}

export async function updateUserStatusApi(token: string, userId: string, status: 'active' | 'suspended') {
  const res = await fetch('/api/admin/user-status', {
    method: 'POST',
    headers: { 
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}` 
    },
    body: JSON.stringify({ userId, status })
  });
  if (!res.ok) throw new Error('Failed to update user status');
  return await res.json();
}

export async function fetchAdminAuditLogsApi(token: string) {
  const res = await fetch('/api/admin/audit-logs', {
    headers: { Authorization: `Bearer ${token}` }
  });
  if (!res.ok) throw new Error('Failed to load audit logs');
  return await res.json();
}

export async function fetchReportedJobsApi(token: string) {
  const res = await fetch('/api/admin/reported-jobs', {
    headers: { Authorization: `Bearer ${token}` }
  });
  if (!res.ok) throw new Error('Failed to load reported jobs');
  return await res.json();
}

export async function actionReportedJobApi(token: string, id: string, action: 'resolve' | 'dismiss') {
  const res = await fetch(`/api/admin/reported-jobs/${id}/action`, {
    method: 'POST',
    headers: { 
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}` 
    },
    body: JSON.stringify({ action })
  });
  if (!res.ok) throw new Error('Failed to take action on reported job');
  return await res.json();
}

// ------------------------------------------
// Real-World Ecosystem Client APIs
// ------------------------------------------

// 1. Opportunities APIs
export async function fetchOpportunitiesApi(params?: {
  category?: string;
  type?: string;
  search?: string;
  collegeId?: string;
  creatorId?: string;
  showAll?: boolean;
  page?: number;
  limit?: number;
}) {
  const query = new URLSearchParams();
  if (params?.category) query.set('category', params.category);
  if (params?.type) query.set('type', params.type);
  if (params?.search) query.set('search', params.search);
  if (params?.collegeId) query.set('collegeId', params.collegeId);
  if (params?.creatorId) query.set('creatorId', params.creatorId);
  if (params?.showAll) query.set('showAll', 'true');
  if (params?.page) query.set('page', String(params.page));
  if (params?.limit) query.set('limit', String(params.limit));

  const qs = query.toString();
  return deduplicatedGet(`opportunities:${qs}`, async () => {
    const res = await fetchWithTimeout(`/api/opportunities?${qs}`, {}, 15000);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Failed to fetch opportunities');
    return data;
  });
}

export async function postOpportunityApi(token: string | null, payload: any) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers['Authorization'] = `Bearer ${token}`;

  const res = await fetch('/api/opportunities', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload)
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to post opportunity');
  return data;
}

export async function updateOpportunityApi(token: string | null, jobId: string, payload: any) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers['Authorization'] = `Bearer ${token}`;

  const res = await fetch(`/api/opportunities/${jobId}`, {
    method: 'PUT',
    headers,
    body: JSON.stringify(payload)
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to update opportunity');
  return data;
}

export async function verifyOpportunityApi(token: string, jobId: string, action: 'approve' | 'reject', evidenceNotes?: string) {
  const res = await fetch(`/api/opportunities/${jobId}/verify`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`
    },
    body: JSON.stringify({ action, evidenceNotes })
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to verify opportunity');
  return data;
}

export async function deleteOpportunityApi(token: string, jobId: string) {
  const res = await fetch(`/api/opportunities/${jobId}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` }
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to delete opportunity');
  return data;
}

// 2. Applications APIs
export async function fetchApplicationsApi(
  params?: { candidateEmail?: string; jobId?: string; collegeName?: string; status?: string },
  token?: string
) {
  const query = new URLSearchParams();
  if (params?.candidateEmail) query.set('candidateEmail', params.candidateEmail);
  if (params?.jobId) query.set('jobId', params.jobId);
  if (params?.collegeName) query.set('collegeName', params.collegeName);
  if (params?.status) query.set('status', params.status);

  const headers: Record<string, string> = {};
  if (token) headers['Authorization'] = `Bearer ${token}`;

  const qs = query.toString();
  return deduplicatedGet(`applications:${token?.slice(0, 10) || 'anon'}:${qs}`, async () => {
    const res = await fetchWithTimeout(`/api/applications?${qs}`, { headers }, 12000);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Failed to fetch applications');
    return data;
  });
}

export async function applyOpportunityApi(token: string | null, payload: { jobId: string; coverLetter?: string; matchScore?: number; candidateEmail?: string; candidateName?: string }) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers['Authorization'] = `Bearer ${token}`;

  const res = await fetch('/api/applications/apply', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload)
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to submit application');
  return data;
}

export async function updateApplicationStatusApi(token: string | null, applicationId: string, payload: {
  status?: string;
  interviewDate?: string;
  interviewTime?: string;
  interviewMode?: string;
  interviewLinkOrVenue?: string;
  recruiterFeedback?: string;
  notes?: string;
}) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers['Authorization'] = `Bearer ${token}`;

  const res = await fetch(`/api/applications/${applicationId}/status`, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload)
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to update application status');
  return data;
}

export async function updateApplicationScheduleApi(token: string | null, applicationId: string, payload: {
  status?: string;
  interviewDate?: string;
  interviewTime?: string;
  interviewMode?: 'Online (Google Meet/Zoom)' | 'In-Person / Campus';
  interviewLinkOrVenue?: string;
  notes?: string;
}) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers['Authorization'] = `Bearer ${token}`;

  const res = await fetch(`/api/applications/${encodeURIComponent(applicationId)}/schedule`, {
    method: 'PUT',
    headers,
    body: JSON.stringify(payload)
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to update interview schedule');
  return data;
}

// 3. Colleges APIs
export async function fetchCollegesApi() {
  const res = await fetch('/api/colleges');
  const data = await res.json();
  if (!res.ok) throw new Error('Failed to fetch colleges');
  return data;
}

export async function registerCollegeApi(payload: any) {
  const res = await fetch('/api/colleges/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to register college');
  return data;
}

export async function fetchCollegeStudentsApi(collegeName?: string, collegeId?: string, token?: string) {
  const query = new URLSearchParams();
  if (collegeName) query.set('collegeName', collegeName);
  if (collegeId) query.set('collegeId', collegeId);

  const headers: Record<string, string> = {};
  if (token) headers['Authorization'] = `Bearer ${token}`;

  const res = await fetch(`/api/colleges/my-students?${query.toString()}`, { headers });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to load college students');
  return data;
}

export async function fetchCollegeAnalyticsApi(collegeName?: string, token?: string) {
  const query = new URLSearchParams();
  if (collegeName) query.set('collegeName', collegeName);

  const headers: Record<string, string> = {};
  if (token) headers['Authorization'] = `Bearer ${token}`;

  const res = await fetch(`/api/colleges/analytics?${query.toString()}`, { headers });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to load college analytics');
  return data;
}

// 4. Companies APIs
export async function fetchCompaniesApi() {
  const res = await fetch('/api/companies');
  const data = await res.json();
  if (!res.ok) throw new Error('Failed to fetch companies');
  return data;
}

// 5. Verification Center APIs (Admin)
export async function fetchPendingVerificationsApi(token: string) {
  const res = await fetch('/api/verification/pending', {
    headers: { Authorization: `Bearer ${token}` }
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to fetch pending verifications');
  return data;
}

export async function actionVerificationApi(token: string, payload: {
  requestId?: string;
  entityType: 'college' | 'company' | 'opportunity';
  entityId: string;
  action: 'approve' | 'reject';
  notes?: string;
}) {
  const res = await fetch('/api/verification/action', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`
    },
    body: JSON.stringify(payload)
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to take action on verification request');
  return data;
}

// 6. Notifications APIs
export async function fetchNotificationsApi(token?: string, role?: string) {
  const headers: Record<string, string> = {};
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const query = role ? `?role=${role}` : '';

  return deduplicatedGet(`notifications:${token?.slice(0, 10) || 'anon'}:${query}`, async () => {
    const res = await fetchWithTimeout(`/api/notifications${query}`, { headers }, 12000);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error('Failed to fetch notifications');
    return data;
  });
}

export async function markNotificationReadApi(id: string, token?: string | null) {
  const headers: Record<string, string> = {};
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const res = await fetch(`/api/notifications/${id}/read`, { method: 'POST', headers });
  return await res.json().catch(() => ({}));
}

// 7. Student Projects API
export async function saveStudentProjectApi(token: string, project: { id?: string; title: string; description: string; technologies: string[]; liveLink?: string; githubLink?: string }) {
  const res = await fetch('/api/user/project', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`
    },
    body: JSON.stringify(project)
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to save project');
  return data;
}

// 8. Certificates API (Strictly UID-Isolated)
export async function fetchCertificatesApi(token: string) {
  return deduplicatedGet(`certificates:${token.slice(0, 10)}`, async () => {
    const res = await fetchWithTimeout('/api/certificates', {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    }, 12000);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Failed to load certificates');
    return data;
  });
}

export async function issueCertificateApi(
  token: string,
  courseId: string,
  score: number,
  extra?: {
    id?: string;
    certificateCode?: string;
    courseTitle?: string;
    instructor?: string;
    issueDate?: string;
    qrData?: string;
  }
) {
  const res = await fetch('/api/certificates/issue', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`
    },
    body: JSON.stringify({ courseId, score, ...(extra || {}) })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to issue certificate');
  return data;
}

export async function uploadCertificateApi(
  token: string,
  payload: {
    id?: string;
    courseTitle: string;
    issuer: string;
    issueDate: string;
    certificateCode?: string;
    credentialUrl?: string;
    fileName?: string;
  }
) {
  const res = await fetch('/api/certificates/upload', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`
    },
    body: JSON.stringify(payload)
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to upload certificate');
  return data;
}

export async function deleteCertificateApi(token: string, certificateId: string) {
  const res = await fetch(`/api/certificates/${encodeURIComponent(certificateId)}`, {
    method: 'DELETE',
    headers: {
      Authorization: `Bearer ${token}`
    }
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to delete certificate');
  return data;
}

// ------------------------------------------
// External Data Integration & Recommendation APIs
// ------------------------------------------

export async function fetchExternalInternshipsApi(params?: { search?: string; source?: string; workMode?: string; isGovernment?: boolean }) {
  const query = new URLSearchParams();
  if (params?.search) query.set('search', params.search);
  if (params?.source) query.set('source', params.source);
  if (params?.workMode) query.set('workMode', params.workMode);
  if (params?.isGovernment !== undefined) query.set('isGovernment', String(params.isGovernment));

  const res = await fetch(`/api/external/internships?${query.toString()}`);
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to fetch external internships');
  return data;
}

export async function fetchExternalJobsApi(params?: { search?: string; location?: string; type?: string }) {
  const query = new URLSearchParams();
  if (params?.search) query.set('search', params.search);
  if (params?.location) query.set('location', params.location);
  if (params?.type) query.set('type', params.type);

  const res = await fetch(`/api/external/jobs?${query.toString()}`);
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to fetch external jobs');
  return data;
}

export async function fetchIntegrationSourcesApi(token?: string) {
  const headers: Record<string, string> = {};
  if (token) headers['Authorization'] = `Bearer ${token}`;

  const res = await fetch('/api/external/sources', { headers });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to fetch integration sources');
  return data;
}

export async function fetchSyncLogsApi(token?: string) {
  const headers: Record<string, string> = {};
  if (token) headers['Authorization'] = `Bearer ${token}`;

  const res = await fetch('/api/external/sync-logs', { headers });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to fetch data sync logs');
  return data;
}

export async function triggerDataSyncApi(token: string, sourceId?: string) {
  const res = await fetch('/api/external/sync/trigger', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`
    },
    body: JSON.stringify({ sourceId })
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to trigger data sync');
  return data;
}

export async function toggleIntegrationSourceApi(token: string, sourceId: string, enabled: boolean) {
  const res = await fetch(`/api/external/sources/${sourceId}/toggle`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`
    },
    body: JSON.stringify({ enabled })
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to update integration source');
  return data;
}

export async function fetchPersonalizedRecommendationsApi(
  studentProfile: any,
  limit: number = 8,
  firestoreInternships: any[] = []
) {
  const res = await fetch('/api/external/recommendations', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ studentProfile, limit, firestoreInternships })
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to fetch personalized recommendations');
  return data;
}



