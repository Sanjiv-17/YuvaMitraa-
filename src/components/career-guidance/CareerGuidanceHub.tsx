import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  Briefcase,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Circle,
  Compass,
  ExternalLink,
  GraduationCap,
  Layers,
  Loader2,
  Lock,
  MessageSquare,
  Mic,
  Plus,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  Target,
  UserCheck,
  X,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import {
  analyzeStudentCareerProfileApi,
  computeCareerGuidanceProfileSignature,
  generateCareerInterviewQuestionsApi,
  generateSelectedCareerPlanApi,
} from '../../services/careerGuidanceApi';
import {
  getCareerGuidanceStateFromFirestore,
  saveCareerGuidanceStateToFirestore,
} from '../../services/firebase';
import {
  CareerGuidanceSavedState,
  CareerInterviewQuestion,
  CareerPathRecommendation,
  CareerProfileAnalysis,
  RecommendedLearningResource,
  SelectedCareerPlan,
} from '../../types/careerGuidance';
import { CareerInternshipMatchesPanel } from './CareerInternshipMatchesPanel';
import { CareerMentorInlineChat } from './CareerMentorInlineChat';

type GuidanceTabId =
  | 'overview'
  | 'skills'
  | 'roadmap'
  | 'internships'
  | 'interview'
  | 'mentor';

function isSafeHttpUrl(url?: string): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export const CareerGuidanceHub: React.FC = () => {
  const {
    user,
    updateUser,
    courses,
    language,
    setActiveTab,
    setSelectedCourseForPlayer,
  } = useApp();

  const uid = user?.id || '';
  const currentProfileSignature = useMemo(
    () => computeCareerGuidanceProfileSignature(user),
    [user]
  );

  const [activeSubTab, setActiveSubTab] = useState<GuidanceTabId>('overview');
  const [isHydratingState, setIsHydratingState] = useState(true);
  const [isAnalyzingProfile, setIsAnalyzingProfile] = useState(false);
  const [isLoadingCareerPlan, setIsLoadingCareerPlan] = useState(false);
  const [isGeneratingInterviewSet, setIsGeneratingInterviewSet] = useState(false);
  const [profileSyncBanner, setProfileSyncBanner] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [analysis, setAnalysis] = useState<CareerProfileAnalysis | null>(null);
  const [selectedCareerId, setSelectedCareerId] = useState<string>('');
  const [careerPlansById, setCareerPlansById] = useState<Record<string, SelectedCareerPlan>>({});
  const [completedTaskIds, setCompletedTaskIds] = useState<string[]>([]);
  const [learnedSkills, setLearnedSkills] = useState<string[]>([]);
  const [practicedQuestionIds, setPracticedQuestionIds] = useState<string[]>([]);
  const [savedProfileSignature, setSavedProfileSignature] = useState<string>('');
  const [lastSavedIso, setLastSavedIso] = useState<string | undefined>(undefined);

  // Quick profile update panel state
  const [isQuickEditOpen, setIsQuickEditOpen] = useState(false);
  const [quickSkillInput, setQuickSkillInput] = useState('');
  const [quickInterestInput, setQuickInterestInput] = useState('');
  const [quickGoalInput, setQuickGoalInput] = useState(user?.careerGoals || '');
  const [isSavingQuickProfile, setIsSavingQuickProfile] = useState(false);

  // Interview prep filter & accordion state
  const [interviewCategoryFilter, setInterviewCategoryFilter] = useState<
    'All' | 'Technical' | 'Project Deep-Dive' | 'Behavioral'
  >('All');
  const [interviewDifficulty, setInterviewDifficulty] = useState<
    'Beginner' | 'Intermediate' | 'Advanced'
  >('Intermediate');
  const [expandedQuestionId, setExpandedQuestionId] = useState<string | null>(null);

  // Mentor prompt handoff (e.g., from Interview Prep)
  const [mentorDraftPrompt, setMentorDraftPrompt] = useState<string>('');

  // Keep latest state in a ref for safe persistence without stale closures
  const latestStateRef = useRef<CareerGuidanceSavedState>({
    profileSignature: '',
    selectedCareerId: '',
    selectedCareerTitle: '',
    completedTaskIds: [],
    learnedSkills: [],
    practicedQuestionIds: [],
    analysis: null,
    careerPlansById: {},
  });

  const selectedCareer: CareerPathRecommendation | null = useMemo(() => {
    const paths = analysis?.careerPaths || [];
    if (paths.length === 0) return null;
    return paths.find((p) => p.id === selectedCareerId) || paths[0];
  }, [analysis, selectedCareerId]);

  const activeCareerPlan: SelectedCareerPlan | null = useMemo(() => {
    if (!selectedCareer) return null;
    return careerPlansById[selectedCareer.id] || null;
  }, [selectedCareer, careerPlansById]);

  useEffect(() => {
    latestStateRef.current = {
      profileSignature: savedProfileSignature || currentProfileSignature,
      selectedCareerId: selectedCareer?.id || selectedCareerId,
      selectedCareerTitle: selectedCareer?.title || '',
      completedTaskIds,
      learnedSkills,
      practicedQuestionIds,
      analysis,
      careerPlansById,
      updatedAt: lastSavedIso,
    };
  }, [
    savedProfileSignature,
    currentProfileSignature,
    selectedCareer,
    selectedCareerId,
    completedTaskIds,
    learnedSkills,
    practicedQuestionIds,
    analysis,
    careerPlansById,
    lastSavedIso,
  ]);

  useEffect(() => {
    setQuickGoalInput(user?.careerGoals || '');
  }, [user?.careerGoals]);

  const persistPrivateState = useCallback(
    async (next: CareerGuidanceSavedState) => {
      if (!uid) return;
      try {
        await saveCareerGuidanceStateToFirestore(uid, next);
        setLastSavedIso(new Date().toISOString());
      } catch {
        // Non-fatal UI fallback
      }
    },
    [uid]
  );

  const loadPlanForCareer = useCallback(
    async (
      career: CareerPathRecommendation,
      options?: { forceRefresh?: boolean; baseState?: CareerGuidanceSavedState }
    ) => {
      if (!career) return;
      const existingPlan = options?.baseState
        ? options.baseState.careerPlansById[career.id]
        : careerPlansById[career.id];

      if (existingPlan && !options?.forceRefresh) {
        return;
      }

      setIsLoadingCareerPlan(true);
      setErrorMessage(null);
      try {
        const plan = await generateSelectedCareerPlanApi(user, career, courses, language);
        const base = options?.baseState || latestStateRef.current;
        const nextPlans = {
          ...(options?.forceRefresh ? {} : base.careerPlansById),
          [career.id]: plan,
        };
        setCareerPlansById(nextPlans);
        const nextState: CareerGuidanceSavedState = {
          ...base,
          profileSignature: currentProfileSignature,
          selectedCareerId: career.id,
          selectedCareerTitle: career.title,
          careerPlansById: nextPlans,
        };
        await persistPrivateState(nextState);
      } catch (err: any) {
        setErrorMessage(
          err?.message || 'Unable to generate your step-by-step career plan right now.'
        );
      } finally {
        setIsLoadingCareerPlan(false);
      }
    },
    [careerPlansById, user, courses, language, currentProfileSignature, persistPrivateState]
  );

  const runFullCareerAnalysis = useCallback(
    async (reasonBanner?: string, preservedProgress?: {
      completedTaskIds: string[];
      learnedSkills: string[];
      practicedQuestionIds: string[];
      preferredCareerTitle?: string;
    }) => {
      setIsAnalyzingProfile(true);
      setErrorMessage(null);
      if (reasonBanner) setProfileSyncBanner(reasonBanner);

      try {
        const freshAnalysis = await analyzeStudentCareerProfileApi(user, courses, language);
        const paths = freshAnalysis.careerPaths || [];
        const preferredTitle = (preservedProgress?.preferredCareerTitle || '').toLowerCase();
        const chosen =
          paths.find((p) => preferredTitle && p.title.toLowerCase() === preferredTitle) ||
          paths[0] ||
          null;

        const nextCompleted = preservedProgress?.completedTaskIds ?? completedTaskIds;
        const nextLearned = preservedProgress?.learnedSkills ?? learnedSkills;
        const nextPracticed = preservedProgress?.practicedQuestionIds ?? practicedQuestionIds;

        setAnalysis(freshAnalysis);
        setSelectedCareerId(chosen?.id || '');
        setCareerPlansById({});
        setSavedProfileSignature(currentProfileSignature);

        const baseState: CareerGuidanceSavedState = {
          profileSignature: currentProfileSignature,
          selectedCareerId: chosen?.id || '',
          selectedCareerTitle: chosen?.title || '',
          completedTaskIds: nextCompleted,
          learnedSkills: nextLearned,
          practicedQuestionIds: nextPracticed,
          analysis: freshAnalysis,
          careerPlansById: {},
        };

        await persistPrivateState(baseState);

        if (chosen) {
          await loadPlanForCareer(chosen, { forceRefresh: true, baseState });
        }

        if (reasonBanner) {
          setProfileSyncBanner('Your career recommendations and roadmap are synced with your latest profile.');
        }
      } catch (err: any) {
        setErrorMessage(err?.message || 'Could not complete your career profile analysis.');
        setProfileSyncBanner(null);
      } finally {
        setIsAnalyzingProfile(false);
      }
    },
    [
      user,
      courses,
      language,
      completedTaskIds,
      learnedSkills,
      practicedQuestionIds,
      currentProfileSignature,
      persistPrivateState,
      loadPlanForCareer,
    ]
  );

  // Hydrate private Firestore state once on mount / UID change
  const hasHydratedUidRef = useRef<string>('');
  useEffect(() => {
    if (!uid || hasHydratedUidRef.current === uid) return;
    hasHydratedUidRef.current = uid;

    let cancelled = false;
    const hydrate = async () => {
      setIsHydratingState(true);
      try {
        const saved = await getCareerGuidanceStateFromFirestore(uid);
        if (cancelled) return;

        if (saved && saved.analysis && Array.isArray(saved.analysis.careerPaths) && saved.analysis.careerPaths.length > 0) {
          setAnalysis(saved.analysis);
          setSelectedCareerId(saved.selectedCareerId || saved.analysis.careerPaths[0].id);
          setCareerPlansById(saved.careerPlansById || {});
          setCompletedTaskIds(saved.completedTaskIds || []);
          setLearnedSkills(saved.learnedSkills || []);
          setPracticedQuestionIds(saved.practicedQuestionIds || []);
          setSavedProfileSignature(saved.profileSignature || '');
          setLastSavedIso(saved.updatedAt);

          // Automatically refresh recommendations if student's profile changed since last analysis
          if (saved.profileSignature && saved.profileSignature !== currentProfileSignature) {
            setIsHydratingState(false);
            await runFullCareerAnalysis(
              'Profile changes detected — updating your personalized career paths and roadmap...',
              {
                completedTaskIds: saved.completedTaskIds || [],
                learnedSkills: saved.learnedSkills || [],
                practicedQuestionIds: saved.practicedQuestionIds || [],
                preferredCareerTitle: saved.selectedCareerTitle,
              }
            );
            return;
          }

          // Ensure selected career has a loaded plan
          const activePath =
            saved.analysis.careerPaths.find((p: CareerPathRecommendation) => p.id === saved.selectedCareerId) ||
            saved.analysis.careerPaths[0];
          if (activePath && !saved.careerPlansById?.[activePath.id]) {
            setIsHydratingState(false);
            await loadPlanForCareer(activePath, {
              baseState: {
                profileSignature: saved.profileSignature || currentProfileSignature,
                selectedCareerId: activePath.id,
                selectedCareerTitle: activePath.title,
                completedTaskIds: saved.completedTaskIds || [],
                learnedSkills: saved.learnedSkills || [],
                practicedQuestionIds: saved.practicedQuestionIds || [],
                analysis: saved.analysis,
                careerPlansById: saved.careerPlansById || {},
              },
            });
            return;
          }
        } else {
          setIsHydratingState(false);
          await runFullCareerAnalysis();
          return;
        }
      } catch {
        // Fall back to fresh analysis
        if (!cancelled) {
          setIsHydratingState(false);
          await runFullCareerAnalysis();
          return;
        }
      } finally {
        if (!cancelled) setIsHydratingState(false);
      }
    };

    hydrate();
    return () => {
      cancelled = true;
    };
  }, [uid]); // eslint-disable-line react-hooks/exhaustive-deps

  // Watch for live profile edits while the user is already inside Career Guidance
  useEffect(() => {
    if (isHydratingState || isAnalyzingProfile) return;
    if (!savedProfileSignature) return;
    if (savedProfileSignature !== currentProfileSignature) {
      runFullCareerAnalysis(
        'Your profile was updated — refreshing your career paths, skill gaps, and roadmap...',
        {
          completedTaskIds,
          learnedSkills,
          practicedQuestionIds,
          preferredCareerTitle: selectedCareer?.title,
        }
      );
    }
  }, [currentProfileSignature, savedProfileSignature, isHydratingState, isAnalyzingProfile]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleSelectCareer = async (career: CareerPathRecommendation) => {
    setSelectedCareerId(career.id);
    const nextState: CareerGuidanceSavedState = {
      ...latestStateRef.current,
      selectedCareerId: career.id,
      selectedCareerTitle: career.title,
    };
    await persistPrivateState(nextState);
    await loadPlanForCareer(career, { baseState: nextState });
  };

  const handleToggleRoadmapTask = async (taskId: string) => {
    const alreadyDone = completedTaskIds.includes(taskId);
    const nextCompleted = alreadyDone
      ? completedTaskIds.filter((id) => id !== taskId)
      : [...completedTaskIds, taskId];
    setCompletedTaskIds(nextCompleted);

    const nextState: CareerGuidanceSavedState = {
      ...latestStateRef.current,
      completedTaskIds: nextCompleted,
    };
    await persistPrivateState(nextState);

    if (!alreadyDone) {
      updateUser({ xpPoints: (user?.xpPoints || 0) + 25 });
    }
  };

  const handleMarkSkillLearned = async (skillName: string) => {
    const clean = skillName.trim();
    if (!clean) return;
    const nextLearned = learnedSkills.includes(clean)
      ? learnedSkills
      : [...learnedSkills, clean];
    setLearnedSkills(nextLearned);

    const nextState: CareerGuidanceSavedState = {
      ...latestStateRef.current,
      learnedSkills: nextLearned,
    };
    await persistPrivateState(nextState);

    // Also add the learned skill to the student's Firebase profile so future recommendations reflect it
    const existingSkills = user?.skills || [];
    const hasSkill = existingSkills.some((s) => s.toLowerCase() === clean.toLowerCase());
    if (!hasSkill) {
      await updateUser({
        skills: [...existingSkills, clean],
        xpPoints: (user?.xpPoints || 0) + 30,
      });
    }
  };

  const handleTogglePracticedQuestion = async (questionId: string) => {
    const nextPracticed = practicedQuestionIds.includes(questionId)
      ? practicedQuestionIds.filter((id) => id !== questionId)
      : [...practicedQuestionIds, questionId];
    setPracticedQuestionIds(nextPracticed);
    await persistPrivateState({
      ...latestStateRef.current,
      practicedQuestionIds: nextPracticed,
    });
  };

  const handleGenerateFreshInterviewQuestions = async () => {
    if (!selectedCareer || !activeCareerPlan) return;
    setIsGeneratingInterviewSet(true);
    setErrorMessage(null);
    try {
      const freshQuestions = await generateCareerInterviewQuestionsApi(
        user,
        selectedCareer.title,
        courses,
        interviewCategoryFilter,
        interviewDifficulty
      );
      if (freshQuestions.length > 0) {
        const updatedPlan: SelectedCareerPlan = {
          ...activeCareerPlan,
          interviewQuestions: freshQuestions,
        };
        const nextPlans = {
          ...careerPlansById,
          [selectedCareer.id]: updatedPlan,
        };
        setCareerPlansById(nextPlans);
        setExpandedQuestionId(freshQuestions[0]?.id || null);
        await persistPrivateState({
          ...latestStateRef.current,
          careerPlansById: nextPlans,
        });
      }
    } catch (err: any) {
      setErrorMessage(err?.message || 'Could not generate fresh interview questions.');
    } finally {
      setIsGeneratingInterviewSet(false);
    }
  };

  const handlePracticeQuestionWithMentor = (q: CareerInterviewQuestion) => {
    setMentorDraftPrompt(
      `Help me practice this ${selectedCareer?.title || 'career'} ${q.category} interview question: "${q.question}". Ask me for my answer first, then evaluate it clearly.`
    );
    setActiveSubTab('mentor');
  };

  const handleQuickSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSavingQuickProfile(true);
    try {
      const addedSkills = quickSkillInput
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const addedInterests = quickInterestInput
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);

      const mergedSkills = Array.from(new Set([...(user?.skills || []), ...addedSkills]));
      const mergedInterests = Array.from(new Set([...(user?.interests || []), ...addedInterests]));

      await updateUser({
        skills: mergedSkills,
        interests: mergedInterests,
        careerGoals: quickGoalInput.trim(),
      });

      setQuickSkillInput('');
      setQuickInterestInput('');
      setIsQuickEditOpen(false);
    } finally {
      setIsSavingQuickProfile(false);
    }
  };

  const handleOpenResource = (res: RecommendedLearningResource) => {
    if (res.type === 'yuvamitraa-course' && res.courseId) {
      const match = courses.find((c) => c.id === res.courseId);
      if (match) {
        setSelectedCourseForPlayer(match);
        setActiveTab('course-player');
        return;
      }
    }
    setActiveTab('learn');
  };

  // Progress calculations
  const allRoadmapTasks = useMemo(
    () => (activeCareerPlan?.roadmapStages || []).flatMap((st) => st.tasks || []),
    [activeCareerPlan]
  );

  const completedRoadmapCount = useMemo(
    () => allRoadmapTasks.filter((t) => completedTaskIds.includes(t.id)).length,
    [allRoadmapTasks, completedTaskIds]
  );

  const roadmapProgressPercent =
    allRoadmapTasks.length > 0
      ? Math.round((completedRoadmapCount / allRoadmapTasks.length) * 100)
      : 0;

  const activeMissingSkills = useMemo(() => {
    const raw = activeCareerPlan?.missingSkillBreakdown || selectedCareer?.missingSkills || [];
    const userSkillLower = new Set(
      [...(user?.skills || []), ...learnedSkills].map((s) => s.toLowerCase())
    );
    return raw.map((item) => ({
      ...item,
      isLearned: userSkillLower.has(item.skill.toLowerCase()),
    }));
  }, [activeCareerPlan, selectedCareer, user?.skills, learnedSkills]);

  const learnedMissingCount = activeMissingSkills.filter((s) => s.isLearned).length;

  const filteredInterviewQuestions = useMemo(() => {
    const list = activeCareerPlan?.interviewQuestions || [];
    if (interviewCategoryFilter === 'All') return list;
    return list.filter((q) => q.category === interviewCategoryFilter);
  }, [activeCareerPlan, interviewCategoryFilter]);

  const practicedCount = useMemo(() => {
    const list = activeCareerPlan?.interviewQuestions || [];
    return list.filter((q) => practicedQuestionIds.includes(q.id)).length;
  }, [activeCareerPlan, practicedQuestionIds]);

  const enrolledCoursesCount = (user?.enrolledCourses || []).length;

  const TABS: Array<{ id: GuidanceTabId; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'overview', label: 'Overview & Paths', icon: Compass },
    { id: 'skills', label: 'Skills & Courses', icon: BookOpen },
    { id: 'roadmap', label: 'Career Roadmap', icon: Layers },
    { id: 'internships', label: 'Internships', icon: Briefcase },
    { id: 'interview', label: 'Interview Prep', icon: Mic },
    { id: 'mentor', label: 'AI Mentor Chat', icon: MessageSquare },
  ];

  const profileSummaryLine = [
    user?.course || user?.education || 'Education not added yet',
    user?.branch || '',
    user?.studyYear || (user?.graduationYear ? `Class of ${user.graduationYear}` : ''),
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <div className="max-w-7xl mx-auto space-y-6 pb-12">
      {/* Header Banner */}
      <header className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-medium text-slate-500 dark:text-slate-400">
              <span className="inline-flex items-center gap-1 text-[#FF7A00] font-semibold">
                <Sparkles className="w-3.5 h-3.5" />
                AI Personalized Career Guidance
              </span>
              <span>·</span>
              <span className="inline-flex items-center gap-1">
                <Lock className="w-3 h-3" />
                Private to your account
              </span>
              {lastSavedIso && (
                <>
                  <span>·</span>
                  <span>Synced with Firebase profile</span>
                </>
              )}
            </div>

            <h1 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-white tracking-tight">
              {selectedCareer
                ? `Career Track: ${selectedCareer.title}`
                : 'Your Personalized Career Guidance Workspace'}
            </h1>

            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400">
              {profileSummaryLine}
              {' · '}
              <span className="tabular-nums">{(user?.skills || []).length}</span> skills
              {' · '}
              <span className="tabular-nums">{(user?.interests || []).length}</span> interests
              {' · '}
              <span className="tabular-nums">{(user?.projects || []).length}</span> projects
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setIsQuickEditOpen((prev) => !prev)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold transition-colors cursor-pointer"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>Quick Update Profile</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('profile')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold transition-colors cursor-pointer"
            >
              <UserCheck className="w-3.5 h-3.5" />
              <span>Full Profile</span>
            </button>
            <button
              type="button"
              disabled={isAnalyzingProfile}
              onClick={() =>
                runFullCareerAnalysis('Re-analyzing your latest profile details...', {
                  completedTaskIds,
                  learnedSkills,
                  practicedQuestionIds,
                  preferredCareerTitle: selectedCareer?.title,
                })
              }
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#FF7A00] hover:bg-[#E06900] disabled:opacity-60 text-white text-xs font-semibold transition-colors cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isAnalyzingProfile ? 'animate-spin' : ''}`} />
              <span>{isAnalyzingProfile ? 'Analyzing...' : 'Refresh Analysis'}</span>
            </button>
          </div>
        </div>

        {/* Inline Quick Profile Update Form */}
        {isQuickEditOpen && (
          <form
            onSubmit={handleQuickSaveProfile}
            className="pt-4 border-t border-slate-200 dark:border-slate-800 grid grid-cols-1 md:grid-cols-3 gap-3"
          >
            <div className="space-y-1">
              <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                Add skills (comma-separated)
              </label>
              <input
                type="text"
                value={quickSkillInput}
                onChange={(e) => setQuickSkillInput(e.target.value)}
                placeholder="e.g. Python, SQL, React"
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-[#0284C7]"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                Add career interests (comma-separated)
              </label>
              <input
                type="text"
                value={quickInterestInput}
                onChange={(e) => setQuickInterestInput(e.target.value)}
                placeholder="e.g. Backend Engineering, Data Science"
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-[#0284C7]"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                Career goal
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={quickGoalInput}
                  onChange={(e) => setQuickGoalInput(e.target.value)}
                  placeholder="e.g. Land a software engineering internship in 6 months"
                  className="flex-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-[#0284C7]"
                />
                <button
                  type="submit"
                  disabled={isSavingQuickProfile}
                  className="px-3.5 py-2 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-semibold cursor-pointer shrink-0 disabled:opacity-60"
                >
                  {isSavingQuickProfile ? 'Saving...' : 'Save & Re-analyze'}
                </button>
              </div>
            </div>
          </form>
        )}

        {/* Learning Progress Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 pt-4 border-t border-slate-100 dark:border-slate-800">
          <div>
            <div className="text-xs text-slate-500 dark:text-slate-400">Roadmap Progress</div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="text-xl font-bold text-slate-900 dark:text-white tabular-nums">
                {roadmapProgressPercent}%
              </span>
              <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                {completedRoadmapCount}/{allRoadmapTasks.length} tasks
              </span>
            </div>
          </div>

          <div>
            <div className="text-xs text-slate-500 dark:text-slate-400">Missing Skills Mastered</div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="text-xl font-bold text-slate-900 dark:text-white tabular-nums">
                {learnedMissingCount}/{activeMissingSkills.length}
              </span>
              <span className="text-xs text-slate-500 dark:text-slate-400">for selected track</span>
            </div>
          </div>

          <div>
            <div className="text-xs text-slate-500 dark:text-slate-400">Interview Prep Practiced</div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="text-xl font-bold text-slate-900 dark:text-white tabular-nums">
                {practicedCount}/{(activeCareerPlan?.interviewQuestions || []).length}
              </span>
              <span className="text-xs text-slate-500 dark:text-slate-400">questions</span>
            </div>
          </div>

          <div>
            <div className="text-xs text-slate-500 dark:text-slate-400">Enrolled Courses</div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="text-xl font-bold text-slate-900 dark:text-white tabular-nums">
                {enrolledCoursesCount}
              </span>
              <span className="text-xs text-slate-500 dark:text-slate-400">YuvaMitraa catalog</span>
            </div>
          </div>
        </div>
      </header>

      {/* Profile Sync / Error Notices */}
      {profileSyncBanner && (
        <div className="px-4 py-3 rounded-xl bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-900 flex items-center justify-between gap-3 text-xs text-sky-900 dark:text-sky-200">
          <div className="flex items-center gap-2">
            {isAnalyzingProfile ? (
              <Loader2 className="w-4 h-4 animate-spin text-[#0284C7] shrink-0" />
            ) : (
              <CheckCircle2 className="w-4 h-4 text-[#0284C7] shrink-0" />
            )}
            <span>{profileSyncBanner}</span>
          </div>
          {!isAnalyzingProfile && (
            <button
              type="button"
              onClick={() => setProfileSyncBanner(null)}
              className="text-sky-700 dark:text-sky-300 hover:opacity-75 cursor-pointer"
              aria-label="Dismiss sync notification"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      )}

      {errorMessage && (
        <div className="px-4 py-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 flex items-center justify-between gap-3 text-xs text-rose-800 dark:text-rose-200">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
            <span>{errorMessage}</span>
          </div>
          <button
            type="button"
            onClick={() => setErrorMessage(null)}
            className="text-rose-700 dark:text-rose-300 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Segmented Navigation Bar */}
      <nav
        aria-label="Career guidance sections"
        className="flex items-center gap-1.5 overflow-x-auto pb-1 border-b border-slate-200 dark:border-slate-800"
      >
        {TABS.map((tab) => {
          const Icon = tab.icon;
          const isActive = activeSubTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveSubTab(tab.id)}
              className={`inline-flex items-center gap-2 px-3.5 py-2.5 text-xs sm:text-sm font-semibold border-b-2 transition-colors whitespace-nowrap cursor-pointer -mb-[5px] ${
                isActive
                  ? 'border-[#FF7A00] text-[#FF7A00]'
                  : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Initial Loading State */}
      {(isHydratingState || (isAnalyzingProfile && !analysis)) ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-10 flex flex-col items-center justify-center text-center gap-3">
          <Loader2 className="w-7 h-7 animate-spin text-[#FF7A00]" />
          <div className="space-y-1 max-w-md">
            <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
              Analyzing your YuvaMitraa student profile...
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Reviewing your education, skills, interests, projects, and goals to recommend tailored career paths and a learning roadmap.
            </p>
          </div>
        </div>
      ) : (
        <>
          {/* TAB 1: OVERVIEW & RECOMMENDED CAREER PATHS */}
          {activeSubTab === 'overview' && analysis && (
            <div className="space-y-6">
              {/* Profile Skill & Interest Analysis */}
              <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-5">
                <div className="space-y-1.5">
                  <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white">
                    Skills &amp; Career Interest Analysis
                  </h2>
                  <p className="text-xs sm:text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
                    {analysis.summary}
                  </p>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 pt-4 border-t border-slate-100 dark:border-slate-800">
                  <div className="space-y-2.5">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      Current Strengths
                    </h3>
                    <ul className="space-y-2.5">
                      {(analysis.currentStrengths || []).map((st, idx) => (
                        <li key={idx} className="text-xs leading-relaxed">
                          <div className="font-semibold text-slate-900 dark:text-white">
                            {st.area}
                          </div>
                          <p className="text-slate-600 dark:text-slate-400">{st.detail}</p>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div className="space-y-2.5">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      Interest Alignment
                    </h3>
                    <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                      {analysis.interestAlignment}
                    </p>
                  </div>

                  <div className="space-y-2.5">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      Key Readiness Gaps to Close
                    </h3>
                    <ul className="space-y-2">
                      {(analysis.readinessGaps || []).map((gap, idx) => (
                        <li
                          key={idx}
                          className="flex items-start gap-2 text-xs text-slate-600 dark:text-slate-400 leading-relaxed"
                        >
                          <Target className="w-3.5 h-3.5 text-[#FF7A00] shrink-0 mt-0.5" />
                          <span>{gap}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              </section>

              {/* Recommended Career Paths */}
              <section className="space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
                  <div>
                    <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white">
                      Recommended Career Paths
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Select a career path to tailor your missing skills, courses, step-by-step roadmap, internships, and interview prep.
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {(analysis.careerPaths || []).map((path) => {
                    const isSelected = selectedCareer?.id === path.id;
                    const fitColor =
                      path.fitLevel === 'Strong Fit'
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : path.fitLevel === 'Good Fit'
                        ? 'text-[#0284C7] dark:text-sky-400'
                        : 'text-amber-700 dark:text-amber-400';

                    return (
                      <div
                        key={path.id}
                        className={`bg-white dark:bg-slate-900 rounded-2xl p-5 flex flex-col justify-between gap-4 border transition-colors ${
                          isSelected
                            ? 'border-[#FF7A00] ring-1 ring-[#FF7A00]/30'
                            : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                        }`}
                      >
                        <div className="space-y-3">
                          <div className="flex items-start justify-between gap-3">
                            <div>
                              <div className="flex flex-wrap items-center gap-x-2 text-xs">
                                <span className={`font-semibold ${fitColor}`}>{path.fitLevel}</span>
                                <span className="text-slate-400">·</span>
                                <span className="text-slate-500 dark:text-slate-400">{path.domain}</span>
                              </div>
                              <h3 className="text-base font-bold text-slate-900 dark:text-white mt-0.5">
                                {path.title}
                              </h3>
                            </div>
                            {isSelected && (
                              <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#FF7A00] shrink-0">
                                <CheckCircle2 className="w-4 h-4" />
                                <span>Active</span>
                              </span>
                            )}
                          </div>

                          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                            {path.fitExplanation}
                          </p>

                          <div className="space-y-1.5 text-xs pt-2 border-t border-slate-100 dark:border-slate-800">
                            {path.matchedSkills.length > 0 && (
                              <div>
                                <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                                  Matched skills:{' '}
                                </span>
                                <span className="text-slate-700 dark:text-slate-300">
                                  {path.matchedSkills.join(' · ')}
                                </span>
                              </div>
                            )}
                            {path.missingSkills.length > 0 && (
                              <div>
                                <span className="font-semibold text-amber-700 dark:text-amber-400">
                                  Key skills to build:{' '}
                                </span>
                                <span className="text-slate-700 dark:text-slate-300">
                                  {path.missingSkills.map((m) => m.skill).join(' · ')}
                                </span>
                              </div>
                            )}
                            {path.typicalRoles.length > 0 && (
                              <div>
                                <span className="font-semibold text-slate-700 dark:text-slate-200">
                                  Typical entry roles:{' '}
                                </span>
                                <span className="text-slate-600 dark:text-slate-400">
                                  {path.typicalRoles.join(' · ')}
                                </span>
                              </div>
                            )}
                            {path.entryOutlookIndia && (
                              <p className="text-slate-500 dark:text-slate-400 pt-1">
                                {path.entryOutlookIndia}
                              </p>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                          <button
                            type="button"
                            onClick={() => handleSelectCareer(path)}
                            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
                              isSelected
                                ? 'bg-orange-50 dark:bg-orange-950/50 text-[#FF7A00]'
                                : 'bg-slate-900 dark:bg-white text-white dark:text-slate-900 hover:opacity-90'
                            }`}
                          >
                            <span>{isSelected ? 'Selected Career Path' : 'Select Career Path'}</span>
                          </button>

                          {isSelected && (
                            <button
                              type="button"
                              onClick={() => setActiveSubTab('roadmap')}
                              className="inline-flex items-center gap-1 text-xs font-semibold text-[#0284C7] dark:text-sky-400 hover:underline cursor-pointer"
                            >
                              <span>Open Roadmap</span>
                              <ArrowRight className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            </div>
          )}

          {/* TAB 2: MISSING SKILLS & RECOMMENDED COURSES */}
          {activeSubTab === 'skills' && (
            <div className="space-y-6">
              {isLoadingCareerPlan && !activeCareerPlan ? (
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-8 flex items-center justify-center gap-3 text-sm text-slate-600 dark:text-slate-400">
                  <Loader2 className="w-5 h-5 animate-spin text-[#FF7A00]" />
                  <span>Preparing skill gap breakdown and real learning resources for {selectedCareer?.title}...</span>
                </div>
              ) : (
                <>
                  {/* Missing Skills Breakdown */}
                  <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-4">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div>
                        <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white">
                          Skill Gap Analysis for {selectedCareer?.title || 'Your Selected Career'}
                        </h2>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          Mark skills as learned to add them to your YuvaMitraa profile and automatically refresh your readiness.
                        </p>
                      </div>
                      {selectedCareer && selectedCareer.matchedSkills.length > 0 && (
                        <div className="text-xs text-emerald-700 dark:text-emerald-400 font-medium">
                          Already matched: {selectedCareer.matchedSkills.join(' · ')}
                        </div>
                      )}
                    </div>

                    <div className="divide-y divide-slate-100 dark:divide-slate-800">
                      {activeMissingSkills.map((item, idx) => (
                        <div
                          key={`${item.skill}-${idx}`}
                          className="py-3.5 first:pt-1 last:pb-0 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                        >
                          <div className="space-y-1 max-w-2xl">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-sm font-semibold text-slate-900 dark:text-white">
                                {item.skill}
                              </span>
                              <span
                                className={`text-xs font-semibold ${
                                  item.priority === 'Core'
                                    ? 'text-[#FF7A00]'
                                    : 'text-[#0284C7] dark:text-sky-400'
                                }`}
                              >
                                · {item.priority} Priority
                              </span>
                              {item.isLearned && (
                                <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                                  · <CheckCircle2 className="w-3.5 h-3.5" /> Added to Profile
                                </span>
                              )}
                            </div>
                            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                              {item.whyItMatters}
                            </p>
                          </div>

                          <button
                            type="button"
                            disabled={item.isLearned}
                            onClick={() => handleMarkSkillLearned(item.skill)}
                            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold transition-colors shrink-0 ${
                              item.isLearned
                                ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400 cursor-default'
                                : 'border border-slate-200 dark:border-slate-700 hover:border-[#FF7A00] text-slate-700 dark:text-slate-200 hover:text-[#FF7A00] cursor-pointer'
                            }`}
                          >
                            {item.isLearned ? (
                              <>
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>Learned</span>
                              </>
                            ) : (
                              <>
                                <Plus className="w-3.5 h-3.5" />
                                <span>Mark Learned &amp; Add to Profile</span>
                              </>
                            )}
                          </button>
                        </div>
                      ))}
                    </div>
                  </section>

                  {/* Recommended Real Courses & Official Learning Portals */}
                  <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-4">
                    <div>
                      <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white">
                        Recommended Courses &amp; Verified Learning Resources
                      </h2>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Matched exclusively from real YuvaMitraa catalog courses and official free public learning portals (SWAYAM, NPTEL, Skill India Digital, official documentation).
                      </p>
                    </div>

                    <div className="divide-y divide-slate-100 dark:divide-slate-800">
                      {(activeCareerPlan?.learningResources || []).map((res) => (
                        <div
                          key={res.id}
                          className="py-4 first:pt-1 last:pb-0 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                        >
                          <div className="space-y-1 max-w-2xl">
                            <div className="flex flex-wrap items-center gap-x-2 text-xs text-slate-500 dark:text-slate-400">
                              <span className="font-semibold text-[#0284C7] dark:text-sky-400">
                                {res.provider}
                              </span>
                              <span>·</span>
                              <span>Builds: {res.targetSkill}</span>
                              {res.level && (
                                <>
                                  <span>·</span>
                                  <span>{res.level}</span>
                                </>
                              )}
                              {res.duration && (
                                <>
                                  <span>·</span>
                                  <span className="tabular-nums">{res.duration}</span>
                                </>
                              )}
                            </div>
                            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                              {res.title}
                            </h3>
                            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                              {res.reason}
                            </p>
                          </div>

                          <div className="shrink-0">
                            {res.type === 'yuvamitraa-course' ? (
                              <button
                                type="button"
                                onClick={() => handleOpenResource(res)}
                                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#FF7A00] hover:bg-[#E06900] text-white text-xs font-semibold transition-colors cursor-pointer"
                              >
                                <GraduationCap className="w-3.5 h-3.5" />
                                <span>Start Course</span>
                              </button>
                            ) : isSafeHttpUrl(res.url) ? (
                              <a
                                href={res.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold transition-colors"
                              >
                                <span>Open Official Resource</span>
                                <ExternalLink className="w-3.5 h-3.5" />
                              </a>
                            ) : null}
                          </div>
                        </div>
                      ))}
                    </div>
                  </section>
                </>
              )}
            </div>
          )}

          {/* TAB 3: STEP-BY-STEP CAREER ROADMAP */}
          {activeSubTab === 'roadmap' && (
            <div className="space-y-5">
              {isLoadingCareerPlan && !activeCareerPlan ? (
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-8 flex items-center justify-center gap-3 text-sm text-slate-600 dark:text-slate-400">
                  <Loader2 className="w-5 h-5 animate-spin text-[#FF7A00]" />
                  <span>Building your personalized step-by-step roadmap for {selectedCareer?.title}...</span>
                </div>
              ) : activeCareerPlan ? (
                <>
                  {/* Roadmap Overview Bar */}
                  <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-3">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div>
                        <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white">
                          Step-by-Step Roadmap: {activeCareerPlan.careerTitle}
                        </h2>
                        <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-0.5">
                          {activeCareerPlan.overview}
                        </p>
                      </div>
                      <div className="text-xs font-semibold text-slate-700 dark:text-slate-300 shrink-0 tabular-nums">
                        Estimated timeline: {activeCareerPlan.estimatedTimeline}
                      </div>
                    </div>

                    <div className="space-y-1.5 pt-1">
                      <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-400">
                        <span>Overall roadmap completion</span>
                        <span className="font-semibold text-slate-900 dark:text-white tabular-nums">
                          {completedRoadmapCount} of {allRoadmapTasks.length} tasks ({roadmapProgressPercent}%)
                        </span>
                      </div>
                      <div className="w-full h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                        <div
                          className="h-full bg-[#FF7A00] transition-all duration-300"
                          style={{ width: `${roadmapProgressPercent}%` }}
                        />
                      </div>
                    </div>
                  </div>

                  {/* Stages */}
                  <div className="space-y-4">
                    {(activeCareerPlan.roadmapStages || []).map((stage) => {
                      const stageDone = (stage.tasks || []).filter((t) =>
                        completedTaskIds.includes(t.id)
                      ).length;
                      const stageTotal = (stage.tasks || []).length;

                      return (
                        <section
                          key={stage.stageNumber}
                          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-4"
                        >
                          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                            <div className="space-y-1">
                              <div className="text-xs font-semibold text-[#0284C7] dark:text-sky-400 tabular-nums">
                                Stage {stage.stageNumber} · {stage.timeframe}
                              </div>
                              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                                {stage.title}
                              </h3>
                              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400">
                                {stage.objective}
                              </p>
                            </div>
                            <span className="text-xs font-semibold text-slate-600 dark:text-slate-300 tabular-nums shrink-0">
                              {stageDone}/{stageTotal} completed
                            </span>
                          </div>

                          <div className="text-xs text-slate-600 dark:text-slate-400 bg-slate-50 dark:bg-slate-800/60 rounded-xl px-3.5 py-2.5 space-y-1">
                            <div>
                              <span className="font-semibold text-slate-800 dark:text-slate-200">
                                Why this stage matters:{' '}
                              </span>
                              {stage.whyThisStage}
                            </div>
                            <div>
                              <span className="font-semibold text-slate-800 dark:text-slate-200">
                                Milestone deliverable:{' '}
                              </span>
                              {stage.milestoneDeliverable}
                            </div>
                          </div>

                          <div className="divide-y divide-slate-100 dark:divide-slate-800">
                            {(stage.tasks || []).map((task) => {
                              const done = completedTaskIds.includes(task.id);
                              return (
                                <button
                                  key={task.id}
                                  type="button"
                                  onClick={() => handleToggleRoadmapTask(task.id)}
                                  className="w-full py-3 first:pt-1 last:pb-0 flex items-start gap-3 text-left group cursor-pointer"
                                >
                                  {done ? (
                                    <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                                  ) : (
                                    <Circle className="w-5 h-5 text-slate-300 dark:text-slate-600 group-hover:text-[#FF7A00] shrink-0 mt-0.5 transition-colors" />
                                  )}
                                  <div className="flex-1 min-w-0">
                                    <div
                                      className={`text-sm font-semibold ${
                                        done
                                          ? 'line-through text-slate-400 dark:text-slate-500'
                                          : 'text-slate-900 dark:text-white'
                                      }`}
                                    >
                                      {task.title}
                                    </div>
                                    <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5 leading-relaxed">
                                      {task.detail}
                                    </p>
                                    <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
                                      Target skill: {task.targetSkill} · Est. {task.estimatedHours} hrs
                                      {!done ? ' · +25 XP on completion' : ''}
                                    </div>
                                  </div>
                                </button>
                              );
                            })}
                          </div>
                        </section>
                      );
                    })}
                  </div>
                </>
              ) : null}
            </div>
          )}

          {/* TAB 4: VERIFIED INTERNSHIPS */}
          {activeSubTab === 'internships' && (
            <CareerInternshipMatchesPanel selectedCareer={selectedCareer} />
          )}

          {/* TAB 5: INTERVIEW PREPARATION */}
          {activeSubTab === 'interview' && (
            <div className="space-y-5">
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white">
                      Interview Preparation: {selectedCareer?.title || 'Selected Career'}
                    </h2>
                    <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400">
                      Role-specific technical, project deep-dive, and behavioral questions tailored to your actual skills and projects.
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <select
                      value={interviewDifficulty}
                      onChange={(e) =>
                        setInterviewDifficulty(
                          e.target.value as 'Beginner' | 'Intermediate' | 'Advanced'
                        )
                      }
                      aria-label="Interview question difficulty"
                      className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
                    >
                      <option value="Beginner">Beginner</option>
                      <option value="Intermediate">Intermediate</option>
                      <option value="Advanced">Advanced</option>
                    </select>

                    <button
                      type="button"
                      disabled={isGeneratingInterviewSet || !selectedCareer}
                      onClick={handleGenerateFreshInterviewQuestions}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#FF7A00] hover:bg-[#E06900] disabled:opacity-60 text-white text-xs font-semibold transition-colors cursor-pointer"
                    >
                      {isGeneratingInterviewSet ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <RefreshCw className="w-3.5 h-3.5" />
                      )}
                      <span>Generate Fresh Set</span>
                    </button>
                  </div>
                </div>

                {/* Category Filters */}
                <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-100 dark:border-slate-800">
                  {(['All', 'Technical', 'Project Deep-Dive', 'Behavioral'] as const).map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setInterviewCategoryFilter(cat)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                        interviewCategoryFilter === cat
                          ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                      }`}
                    >
                      {cat}
                    </button>
                  ))}
                </div>
              </div>

              {isLoadingCareerPlan && !activeCareerPlan ? (
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-8 flex items-center justify-center gap-3 text-sm text-slate-600 dark:text-slate-400">
                  <Loader2 className="w-5 h-5 animate-spin text-[#FF7A00]" />
                  <span>Preparing tailored interview questions...</span>
                </div>
              ) : (
                <div className="space-y-3">
                  {filteredInterviewQuestions.map((q) => {
                    const isExpanded = expandedQuestionId === q.id;
                    const isPracticed = practicedQuestionIds.includes(q.id);

                    return (
                      <article
                        key={q.id}
                        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <button
                            type="button"
                            onClick={() => setExpandedQuestionId(isExpanded ? null : q.id)}
                            className="flex-1 text-left space-y-1 cursor-pointer"
                          >
                            <div className="flex flex-wrap items-center gap-x-2 text-xs text-slate-500 dark:text-slate-400">
                              <span className="font-semibold text-[#0284C7] dark:text-sky-400">
                                {q.category}
                              </span>
                              <span>·</span>
                              <span>{q.difficulty}</span>
                              {isPracticed && (
                                <>
                                  <span>·</span>
                                  <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                                    Practiced
                                  </span>
                                </>
                              )}
                            </div>
                            <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white leading-snug">
                              {q.question}
                            </h3>
                          </button>

                          <button
                            type="button"
                            onClick={() => setExpandedQuestionId(isExpanded ? null : q.id)}
                            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
                            aria-label={isExpanded ? 'Collapse answer guide' : 'Expand answer guide'}
                          >
                            {isExpanded ? (
                              <ChevronUp className="w-4 h-4" />
                            ) : (
                              <ChevronDown className="w-4 h-4" />
                            )}
                          </button>
                        </div>

                        {isExpanded && (
                          <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-3 text-xs leading-relaxed">
                            <div>
                              <span className="font-semibold text-slate-800 dark:text-slate-200">
                                Why interviewers ask this:{' '}
                              </span>
                              <span className="text-slate-600 dark:text-slate-400">{q.whyAsked}</span>
                            </div>

                            {q.keyPointsToCover && q.keyPointsToCover.length > 0 && (
                              <div className="space-y-1">
                                <div className="font-semibold text-slate-800 dark:text-slate-200">
                                  Key points to cover:
                                </div>
                                <ul className="list-disc pl-5 space-y-1 text-slate-600 dark:text-slate-400">
                                  {q.keyPointsToCover.map((pt, idx) => (
                                    <li key={idx}>{pt}</li>
                                  ))}
                                </ul>
                              </div>
                            )}

                            <div className="bg-slate-50 dark:bg-slate-800/60 rounded-xl px-3.5 py-2.5">
                              <span className="font-semibold text-slate-800 dark:text-slate-200">
                                Answer framework:{' '}
                              </span>
                              <span className="text-slate-600 dark:text-slate-400">
                                {q.sampleFramework}
                              </span>
                            </div>
                          </div>
                        )}

                        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                          <button
                            type="button"
                            onClick={() => handleTogglePracticedQuestion(q.id)}
                            className={`inline-flex items-center gap-1.5 text-xs font-semibold cursor-pointer ${
                              isPracticed
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                            }`}
                          >
                            {isPracticed ? (
                              <CheckCircle2 className="w-4 h-4" />
                            ) : (
                              <Circle className="w-4 h-4" />
                            )}
                            <span>{isPracticed ? 'Marked as Practiced' : 'Mark as Practiced'}</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => handlePracticeQuestionWithMentor(q)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-orange-50 dark:bg-orange-950/50 text-[#FF7A00] hover:bg-orange-100 dark:hover:bg-orange-950 text-xs font-semibold transition-colors cursor-pointer"
                          >
                            <MessageSquare className="w-3.5 h-3.5" />
                            <span>Practice with AI Mentor</span>
                          </button>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* TAB 6: AI MENTOR CHAT */}
          {activeSubTab === 'mentor' && (
            <CareerMentorInlineChat
              selectedCareer={selectedCareer}
              careerPlan={activeCareerPlan}
              completedTasksCount={completedRoadmapCount}
              totalTasksCount={allRoadmapTasks.length}
              learnedSkills={learnedSkills}
              initialDraftPrompt={mentorDraftPrompt}
              onConsumeDraftPrompt={() => setMentorDraftPrompt('')}
            />
          )}
        </>
      )}
    </div>
  );
};
