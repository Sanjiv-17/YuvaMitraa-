export type HackathonCategory =
  | 'All'
  | 'AI/ML'
  | 'Cybersecurity'
  | 'Web Development'
  | 'IoT'
  | 'Robotics'
  | 'Data Science';

export type HackathonScope = 'All' | 'College' | 'National' | 'International';

export interface HackathonEvent {
  id: string;
  name: string;
  organizer: string;
  date: string;
  venue: string;
  prizeMoney: string;
  eligibility: string;
  registrationUrl: string;
  category: Exclude<HackathonCategory, 'All'>;
  scope: Exclude<HackathonScope, 'All'>;
  mode?: 'Online' | 'Offline' | 'Hybrid';
  source: string;
  themes?: string[];
  savedAt?: string;
}

export interface HackathonSearchResponse {
  hackathons: HackathonEvent[];
  sourcesUsed: string[];
  groundingSources?: { title: string; uri: string }[];
  fetchedAt: string;
  notice?: string;
}

export type ProjectDifficulty = 'Beginner' | 'Intermediate' | 'Advanced';
export type ProjectTeamMode = 'Individual' | 'Team';
export type ProjectStatus = 'Planned' | 'In Progress' | 'Completed';

export type InnovativeDomain =
  | 'AI & Machine Learning'
  | 'Cybersecurity'
  | 'Healthcare'
  | 'Agriculture'
  | 'Smart Cities'
  | 'Environmental Protection'
  | 'Education'
  | 'IoT & Robotics';

export interface StudentProjectIdea {
  id: string;
  title: string;
  domain: string;
  difficulty: ProjectDifficulty;
  teamMode: ProjectTeamMode;
  problemStatement: string;
  abstract: string;
  proposedSolution: string;
  technologiesAndTools: string[];
  requiredSkills: string[];
  implementationSteps: string[];
  expectedResults: string;
  estimatedTime: string;
  realWorldApplications: string[];
  innovationAndUniqueness: string;
  source?: 'recommendation' | 'innovative-generator';
}

export interface ProjectRoadmapTask {
  id: string;
  title: string;
  estimatedHours: number;
  deliverable: string;
}

export interface ProjectRoadmapWeek {
  weekNumber: number;
  phase: string;
  title: string;
  summary: string;
  resources: string[];
  tasks: ProjectRoadmapTask[];
}

export interface ProjectLearningRoadmap {
  projectTitle: string;
  totalWeeks: number;
  complexity: ProjectDifficulty;
  overview: string;
  milestones: string[];
  weeks: ProjectRoadmapWeek[];
  generatedAt: string;
}

export interface SavedStudentProject extends StudentProjectIdea {
  status: ProjectStatus;
  savedAt: string;
  notes?: string;
  roadmap?: ProjectLearningRoadmap;
  completedTaskIds: string[];
}

export interface ProjectRecommendationInput {
  branch: string;
  semester: string;
  programmingKnowledge: string;
  technicalSkills: string[];
  interestedDomain: string;
  difficultyLevel: ProjectDifficulty;
  teamMode: ProjectTeamMode;
}

export interface RecommendationHistoryEntry {
  id: string;
  createdAt: string;
  inputs: ProjectRecommendationInput;
  projects: StudentProjectIdea[];
}

export type ProjectGuideTopic =
  | 'Project Selection'
  | 'Architecture & Diagrams'
  | 'Database Design'
  | 'Frontend & Backend'
  | 'Coding & Debugging'
  | 'Documentation & Report'
  | 'PPT & Hackathon Pitch';

export interface ProjectGuideMessage {
  id: string;
  sender: 'user' | 'assistant';
  text: string;
  timestamp: string;
  suggestedQuestions?: string[];
}

export type StudentModeSection =
  | 'dashboard'
  | 'hackathons'
  | 'recommendations'
  | 'ideas'
  | 'guide'
  | 'roadmap'
  | 'saved';
