import { auth } from './firebase';
import {
  HackathonCategory,
  HackathonScope,
  HackathonSearchResponse,
  InnovativeDomain,
  ProjectDifficulty,
  ProjectGuideTopic,
  ProjectLearningRoadmap,
  ProjectRecommendationInput,
  ProjectTeamMode,
  StudentProjectIdea,
} from '../types/studentMode';

async function getStudentModeAuthHeaders(forceRefresh: boolean = false): Promise<Record<string, string>> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  try {
    if (auth.currentUser) {
      const idToken = await auth.currentUser.getIdToken(forceRefresh);
      if (idToken) {
        headers['Authorization'] = `Bearer ${idToken}`;
        return headers;
      }
    }
  } catch {
    // fallback to stored session token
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

async function postStudentMode<T>(path: string, body: Record<string, any>, timeoutMs: number = 60000): Promise<T> {
  const send = async (forceRefresh: boolean): Promise<Response> => {
    const headers = await getStudentModeAuthHeaders(forceRefresh);
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : undefined;
    try {
      return await fetch(path, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        ...(controller ? { signal: controller.signal } : {}),
      });
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        throw new Error('The request timed out. Please check your connection and try again.');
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
    throw new Error(data?.error || `Request failed (${res.status}). Please try again.`);
  }
  return data as T;
}

export function fetchLiveHackathons(params: {
  category?: HackathonCategory;
  scope?: HackathonScope;
  searchQuery?: string;
  forceRefresh?: boolean;
  useLiveWebSearch?: boolean;
}): Promise<HackathonSearchResponse> {
  return postStudentMode<HackathonSearchResponse>('/api/student-mode/hackathons', params, 55000);
}

export async function generateProjectRecommendations(
  inputs: ProjectRecommendationInput,
  previousTitles: string[] = []
): Promise<StudentProjectIdea[]> {
  const res = await postStudentMode<{ projects: StudentProjectIdea[] }>(
    '/api/student-mode/recommend-projects',
    { ...inputs, previousTitles },
    60000
  );
  return Array.isArray(res?.projects) ? res.projects : [];
}

export async function generateInnovativeProjectIdeas(params: {
  domain: InnovativeDomain;
  customFocus?: string;
  difficultyLevel: ProjectDifficulty;
  teamMode: ProjectTeamMode;
  excludeTitles?: string[];
}): Promise<StudentProjectIdea[]> {
  const res = await postStudentMode<{ ideas: StudentProjectIdea[] }>(
    '/api/student-mode/innovative-ideas',
    params,
    60000
  );
  return Array.isArray(res?.ideas) ? res.ideas : [];
}

export function askProjectGuide(params: {
  message: string;
  history: { sender: 'user' | 'assistant'; text: string }[];
  topic: ProjectGuideTopic;
  selectedProject?: StudentProjectIdea | null;
  studentContext?: {
    name?: string;
    branch?: string;
    semester?: string;
    skills?: string[];
  };
}): Promise<{ reply: string; suggestedQuestions: string[] }> {
  return postStudentMode<{ reply: string; suggestedQuestions: string[] }>(
    '/api/student-mode/project-guide',
    params,
    60000
  );
}

export function generateProjectLearningRoadmap(params: {
  projectTitle: string;
  domain: string;
  difficulty: ProjectDifficulty;
  teamMode: ProjectTeamMode;
  technologiesAndTools?: string[];
  problemStatement?: string;
  proposedSolution?: string;
}): Promise<ProjectLearningRoadmap> {
  return postStudentMode<ProjectLearningRoadmap>(
    '/api/student-mode/project-roadmap',
    params,
    60000
  );
}
