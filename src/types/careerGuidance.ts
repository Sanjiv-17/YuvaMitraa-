import { Job } from './index';

export interface CareerMissingSkill {
  skill: string;
  priority: 'Core' | 'Recommended';
  whyItMatters: string;
}

export interface CareerPathRecommendation {
  id: string;
  title: string;
  domain: string;
  fitLevel: 'Strong Fit' | 'Good Fit' | 'Emerging Fit';
  fitExplanation: string;
  matchedSkills: string[];
  missingSkills: CareerMissingSkill[];
  typicalRoles: string[];
  entryOutlookIndia: string;
}

export interface CareerProfileAnalysis {
  summary: string;
  currentStrengths: Array<{
    area: string;
    detail: string;
  }>;
  interestAlignment: string;
  readinessGaps: string[];
  careerPaths: CareerPathRecommendation[];
  generatedAt: string;
}

export interface RecommendedLearningResource {
  id: string;
  title: string;
  provider: string;
  type: 'yuvamitraa-course' | 'official-portal';
  targetSkill: string;
  reason: string;
  courseId?: string;
  url?: string;
  duration?: string;
  level?: string;
}

export interface CareerRoadmapTask {
  id: string;
  title: string;
  detail: string;
  targetSkill: string;
  estimatedHours: number;
}

export interface CareerRoadmapStage {
  stageNumber: number;
  title: string;
  timeframe: string;
  objective: string;
  whyThisStage: string;
  milestoneDeliverable: string;
  tasks: CareerRoadmapTask[];
}

export interface CareerInterviewQuestion {
  id: string;
  category: 'Technical' | 'Project Deep-Dive' | 'Behavioral';
  difficulty: 'Beginner' | 'Intermediate' | 'Advanced';
  question: string;
  whyAsked: string;
  keyPointsToCover: string[];
  sampleFramework: string;
}

export interface SelectedCareerPlan {
  careerId: string;
  careerTitle: string;
  overview: string;
  estimatedTimeline: string;
  missingSkillBreakdown: CareerMissingSkill[];
  learningResources: RecommendedLearningResource[];
  roadmapStages: CareerRoadmapStage[];
  interviewQuestions: CareerInterviewQuestion[];
  generatedAt: string;
}

export type InternshipEligibilityStatus =
  | 'Eligible — Strong Match'
  | 'Eligible — Build Missing Skills'
  | 'Check Requirements'
  | 'Requirements Not Confirmed';

export interface EvaluatedInternshipMatch {
  job: Job;
  eligibilityStatus: InternshipEligibilityStatus;
  eligibilityExplanation: string;
  matchReason: string;
  matchedSkills: string[];
  missingSkills: string[];
  educationCheckNote: string;
  careerAlignmentScore: number;
}

export interface CareerGuidanceSavedState {
  profileSignature: string;
  selectedCareerId: string;
  selectedCareerTitle: string;
  completedTaskIds: string[];
  learnedSkills: string[];
  practicedQuestionIds: string[];
  analysis: CareerProfileAnalysis | null;
  careerPlansById: Record<string, SelectedCareerPlan>;
  updatedAt?: string;
}
