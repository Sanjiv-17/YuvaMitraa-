import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  LayoutDashboard,
  Trophy,
  Sparkles,
  Lightbulb,
  MessageSquare,
  Map,
  Bookmark,
  ArrowRight,
  GraduationCap,
  CheckCircle2,
  FolderKanban,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import {
  HackathonEvent,
  ProjectLearningRoadmap,
  ProjectStatus,
  RecommendationHistoryEntry,
  SavedStudentProject,
  StudentModeSection,
  StudentProjectIdea,
} from '../../types/studentMode';
import {
  getStudentModeHistoryFromFirestore,
  getStudentModeWorkspaceFromFirestore,
  saveStudentModeHistoryToFirestore,
  saveStudentModeWorkspaceToFirestore,
} from '../../services/firebase';
import { HackathonFinder } from './HackathonFinder';
import { ProjectRecommender } from './ProjectRecommender';
import { InnovativeIdeaGenerator } from './InnovativeIdeaGenerator';
import { ProjectGuideChat } from './ProjectGuideChat';
import { ProjectRoadmapBuilder } from './ProjectRoadmapBuilder';
import { SavedTracker } from './SavedTracker';

const NAV_SECTIONS: {
  id: StudentModeSection;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  { id: 'dashboard', label: 'Overview', icon: LayoutDashboard },
  { id: 'hackathons', label: 'Hackathons', icon: Trophy },
  { id: 'recommendations', label: 'AI Projects', icon: Sparkles },
  { id: 'ideas', label: 'Idea Generator', icon: Lightbulb },
  { id: 'guide', label: 'Project Guide', icon: MessageSquare },
  { id: 'roadmap', label: 'Roadmap', icon: Map },
  { id: 'saved', label: 'Saved & Track', icon: Bookmark },
];

export const StudentModeHub: React.FC = () => {
  const { user } = useApp();
  const uid = user?.id || '';
  const workspaceCacheKey = `ym_student_mode_workspace_${uid || 'guest'}`;
  const historyCacheKey = `ym_student_mode_history_${uid || 'guest'}`;

  const [activeSection, setActiveSection] = useState<StudentModeSection>('dashboard');
  const [savedProjects, setSavedProjects] = useState<SavedStudentProject[]>([]);
  const [savedHackathons, setSavedHackathons] = useState<HackathonEvent[]>([]);
  const [recommendationHistory, setRecommendationHistory] = useState<RecommendationHistoryEntry[]>([]);
  const [selectedProjectForTools, setSelectedProjectForTools] = useState<StudentProjectIdea | null>(null);
  const [hydratedUid, setHydratedUid] = useState<string>('');

  // Load user-isolated Student Mode state from local cache + Firestore whenever authenticated UID changes
  useEffect(() => {
    let cancelled = false;
    setSavedProjects([]);
    setSavedHackathons([]);
    setRecommendationHistory([]);
    setSelectedProjectForTools(null);

    if (!uid) {
      setHydratedUid('');
      return;
    }

    try {
      const cachedWs = localStorage.getItem(workspaceCacheKey);
      if (cachedWs) {
        const parsed = JSON.parse(cachedWs);
        if (Array.isArray(parsed?.savedProjects)) setSavedProjects(parsed.savedProjects);
        if (Array.isArray(parsed?.savedHackathons)) setSavedHackathons(parsed.savedHackathons);
      }
      const cachedHist = localStorage.getItem(historyCacheKey);
      if (cachedHist) {
        const parsed = JSON.parse(cachedHist);
        if (Array.isArray(parsed?.recommendationHistory)) {
          setRecommendationHistory(parsed.recommendationHistory);
        }
      }
    } catch {
      // ignore corrupted cache
    }

    (async () => {
      const [wsDoc, histDoc] = await Promise.all([
        getStudentModeWorkspaceFromFirestore(uid),
        getStudentModeHistoryFromFirestore(uid),
      ]);
      if (cancelled) return;
      if (wsDoc) {
        setSavedProjects(wsDoc.savedProjects || []);
        setSavedHackathons(wsDoc.savedHackathons || []);
        try {
          localStorage.setItem(
            workspaceCacheKey,
            JSON.stringify({
              savedProjects: wsDoc.savedProjects || [],
              savedHackathons: wsDoc.savedHackathons || [],
            })
          );
        } catch {
          // ignore
        }
      }
      if (histDoc) {
        setRecommendationHistory(histDoc.recommendationHistory || []);
        try {
          localStorage.setItem(
            historyCacheKey,
            JSON.stringify({ recommendationHistory: histDoc.recommendationHistory || [] })
          );
        } catch {
          // ignore
        }
      }
      setHydratedUid(uid);
    })();

    return () => {
      cancelled = true;
    };
  }, [uid, workspaceCacheKey, historyCacheKey]);

  const persistWorkspace = useCallback(
    (nextProjects: SavedStudentProject[], nextHackathons: HackathonEvent[]) => {
      if (!uid) return;
      const cappedProjects = nextProjects.slice(0, 30);
      const cappedHackathons = nextHackathons.slice(0, 40);
      try {
        localStorage.setItem(
          workspaceCacheKey,
          JSON.stringify({ savedProjects: cappedProjects, savedHackathons: cappedHackathons })
        );
      } catch {
        // ignore storage quota
      }
      saveStudentModeWorkspaceToFirestore(uid, {
        savedProjects: cappedProjects,
        savedHackathons: cappedHackathons,
      }).catch(() => {});
    },
    [uid, workspaceCacheKey]
  );

  const persistHistory = useCallback(
    (nextHistory: RecommendationHistoryEntry[]) => {
      if (!uid) return;
      const capped = nextHistory.slice(0, 10);
      try {
        localStorage.setItem(historyCacheKey, JSON.stringify({ recommendationHistory: capped }));
      } catch {
        // ignore storage quota
      }
      saveStudentModeHistoryToFirestore(uid, { recommendationHistory: capped }).catch(() => {});
    },
    [uid, historyCacheKey]
  );

  const handleToggleSaveProject = useCallback(
    (project: StudentProjectIdea) => {
      setSavedProjects((prev) => {
        const exists = prev.some((p) => p.title.toLowerCase() === project.title.toLowerCase());
        const next = exists
          ? prev.filter((p) => p.title.toLowerCase() !== project.title.toLowerCase())
          : [
              {
                ...project,
                status: 'Planned' as ProjectStatus,
                savedAt: new Date().toISOString(),
                completedTaskIds: [],
              },
              ...prev,
            ].slice(0, 30);
        persistWorkspace(next, savedHackathons);
        return next;
      });
    },
    [persistWorkspace, savedHackathons]
  );

  const handleToggleSaveHackathon = useCallback(
    (hackathon: HackathonEvent) => {
      setSavedHackathons((prev) => {
        const exists = prev.some((h) => h.id === hackathon.id);
        const next = exists
          ? prev.filter((h) => h.id !== hackathon.id)
          : [{ ...hackathon, savedAt: new Date().toISOString() }, ...prev].slice(0, 40);
        persistWorkspace(savedProjects, next);
        return next;
      });
    },
    [persistWorkspace, savedProjects]
  );

  const handleRecordRecommendationBatch = useCallback(
    (entry: RecommendationHistoryEntry) => {
      setRecommendationHistory((prev) => {
        const next = [entry, ...prev].slice(0, 10);
        persistHistory(next);
        return next;
      });
    },
    [persistHistory]
  );

  const handleSaveRoadmapToProject = useCallback(
    (project: StudentProjectIdea, roadmap: ProjectLearningRoadmap) => {
      setSavedProjects((prev) => {
        const idx = prev.findIndex((p) => p.title.toLowerCase() === project.title.toLowerCase());
        let next: SavedStudentProject[];
        if (idx >= 0) {
          next = prev.map((p, i) => (i === idx ? { ...p, roadmap } : p));
        } else {
          next = [
            {
              ...project,
              status: 'In Progress' as ProjectStatus,
              savedAt: new Date().toISOString(),
              roadmap,
              completedTaskIds: [],
            },
            ...prev,
          ].slice(0, 30);
        }
        persistWorkspace(next, savedHackathons);
        return next;
      });
    },
    [persistWorkspace, savedHackathons]
  );

  const handleToggleTaskComplete = useCallback(
    (projectTitle: string, taskId: string) => {
      setSavedProjects((prev) => {
        const next = prev.map((p) => {
          if (p.title.toLowerCase() !== projectTitle.toLowerCase()) return p;
          const current = p.completedTaskIds || [];
          const updatedIds = current.includes(taskId)
            ? current.filter((id) => id !== taskId)
            : [...current, taskId];
          const totalTasks = p.roadmap
            ? p.roadmap.weeks.reduce((sum, w) => sum + w.tasks.length, 0)
            : 0;
          const nextStatus: ProjectStatus =
            totalTasks > 0 && updatedIds.length >= totalTasks
              ? 'Completed'
              : updatedIds.length > 0
              ? 'In Progress'
              : p.status;
          return { ...p, completedTaskIds: updatedIds, status: nextStatus };
        });
        persistWorkspace(next, savedHackathons);
        return next;
      });
    },
    [persistWorkspace, savedHackathons]
  );

  const handleUpdateProjectStatus = useCallback(
    (projectId: string, status: ProjectStatus) => {
      setSavedProjects((prev) => {
        const next = prev.map((p) => (p.id === projectId ? { ...p, status } : p));
        persistWorkspace(next, savedHackathons);
        return next;
      });
    },
    [persistWorkspace, savedHackathons]
  );

  const handleRemoveProject = useCallback(
    (projectId: string) => {
      setSavedProjects((prev) => {
        const next = prev.filter((p) => p.id !== projectId);
        persistWorkspace(next, savedHackathons);
        return next;
      });
    },
    [persistWorkspace, savedHackathons]
  );

  const handleRemoveHackathon = useCallback(
    (hackathonId: string) => {
      setSavedHackathons((prev) => {
        const next = prev.filter((h) => h.id !== hackathonId);
        persistWorkspace(savedProjects, next);
        return next;
      });
    },
    [persistWorkspace, savedProjects]
  );

  const handleOpenRoadmap = useCallback((project: StudentProjectIdea) => {
    setSelectedProjectForTools(project);
    setActiveSection('roadmap');
  }, []);

  const handleAskGuide = useCallback((project: StudentProjectIdea) => {
    setSelectedProjectForTools(project);
    setActiveSection('guide');
  }, []);

  const totalCompletedTasks = useMemo(
    () => savedProjects.reduce((sum, p) => sum + (p.completedTaskIds?.length || 0), 0),
    [savedProjects]
  );

  const firstName = (user?.name || 'Engineer').split(' ')[0];

  const dashboardModules: {
    id: StudentModeSection;
    title: string;
    description: string;
    cta: string;
    icon: React.ComponentType<{ className?: string }>;
    accent: 'blue' | 'purple';
  }[] = [
    {
      id: 'hackathons',
      title: 'Explore Hackathons',
      description: 'Discover verified college, national, and international hackathons with real registration links across 6 technical tracks.',
      cta: 'Browse Live Events',
      icon: Trophy,
      accent: 'blue',
    },
    {
      id: 'recommendations',
      title: 'AI Project Recommendations',
      description: 'Get 5 personalized project blueprints tailored to your engineering branch, semester, skills, and team size.',
      cta: 'Get 5 Projects',
      icon: Sparkles,
      accent: 'purple',
    },
    {
      id: 'ideas',
      title: 'Innovative Project Ideas',
      description: 'Generate original, non-cliché project concepts across AI/ML, Cybersecurity, Healthcare, Agriculture, Smart Cities, and IoT.',
      cta: 'Generate Ideas',
      icon: Lightbulb,
      accent: 'blue',
    },
    {
      id: 'guide',
      title: 'Project Mentor AI Chatbot',
      description: 'Ask beginner-friendly questions on architecture diagrams, database design, coding, debugging, reports, and hackathon PPTs.',
      cta: 'Open Project Guide',
      icon: MessageSquare,
      accent: 'purple',
    },
    {
      id: 'roadmap',
      title: 'Learning Roadmap',
      description: 'Generate an adaptive week-by-week schedule from learning technologies to testing and final hackathon presentation.',
      cta: 'Plan Roadmap',
      icon: Map,
      accent: 'blue',
    },
    {
      id: 'saved',
      title: 'Saved Projects & Tracker',
      description: 'Track completed roadmap tasks, update build statuses, review saved hackathons, and reopen past AI recommendations.',
      cta: 'Open Workspace',
      icon: Bookmark,
      accent: 'purple',
    },
  ];

  return (
    <div className="space-y-6" data-hydrated-uid={hydratedUid}>
      {/* Student Mode Top Navigation Header */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-blue-600 to-purple-600 text-white flex items-center justify-center shrink-0">
              <GraduationCap className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-white leading-tight">
                Student Mode — Hackathon &amp; Project Studio
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                AI Hackathon Discovery · Personalized Project Blueprints · Build Mentor &amp; Tracker
              </p>
            </div>
          </div>

          <div className="flex items-center gap-4 text-xs text-slate-600 dark:text-slate-300 tabular-nums shrink-0">
            <span>
              <strong className="text-blue-700 dark:text-blue-400">{savedProjects.length}</strong> Saved Projects
            </span>
            <span aria-hidden="true">·</span>
            <span>
              <strong className="text-purple-700 dark:text-purple-400">{savedHackathons.length}</strong> Hackathons
            </span>
            <span aria-hidden="true">·</span>
            <span>
              <strong className="text-slate-900 dark:text-white">{totalCompletedTasks}</strong> Tasks Done
            </span>
          </div>
        </div>

        {/* Clean Single-Line Section Tabs */}
        <nav
          aria-label="Student Mode navigation"
          className="flex items-center gap-1.5 overflow-x-auto pt-3 border-t border-slate-100 dark:border-slate-800 pb-0.5"
        >
          {NAV_SECTIONS.map((sec) => {
            const Icon = sec.icon;
            const active = activeSection === sec.id;
            return (
              <button
                key={sec.id}
                type="button"
                onClick={() => setActiveSection(sec.id)}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-gradient-to-r from-blue-600 to-purple-600 text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-blue-50 dark:hover:bg-slate-800 hover:text-blue-700 dark:hover:text-blue-300'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{sec.label}</span>
              </button>
            );
          })}
        </nav>
      </div>

      {/* SECTION 1: STUDENT MODE DASHBOARD OVERVIEW */}
      {activeSection === 'dashboard' && (
        <div className="space-y-6">
          {/* Welcome Hero Banner (Blue + Purple + White) */}
          <section className="rounded-2xl bg-gradient-to-br from-blue-700 via-indigo-700 to-purple-700 text-white p-6 sm:p-8">
            <div className="max-w-3xl space-y-3">
              <p className="text-xs font-medium text-blue-100">
                Welcome to Student Mode{user?.branch ? ` · ${user.branch}` : ''}
              </p>
              <h2 className="text-2xl sm:text-3xl font-bold leading-tight text-balance">
                Build standout college projects and win your next hackathon, {firstName}.
              </h2>
              <p className="text-sm text-blue-100/95 leading-relaxed max-w-2xl">
                Discover real upcoming hackathons, receive 5 AI-tailored project blueprints for your branch and semester, map out a week-by-week build roadmap, and get instant guidance on code, architecture, and pitch decks.
              </p>
              <div className="flex flex-wrap items-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setActiveSection('recommendations')}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold bg-white text-blue-800 hover:bg-blue-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Sparkles className="w-4 h-4 text-purple-600" />
                  <span>Get AI Project Recommendations</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveSection('hackathons')}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-medium bg-white/15 hover:bg-white/25 text-white border border-white/25 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Trophy className="w-4 h-4" />
                  <span>Explore Live Hackathons</span>
                </button>
              </div>
            </div>
          </section>

          {/* 6 Core Feature Cards */}
          <section className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {dashboardModules.map((mod) => {
              const Icon = mod.icon;
              return (
                <button
                  key={mod.id}
                  type="button"
                  onClick={() => setActiveSection(mod.id)}
                  className="text-left bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-blue-400 dark:hover:border-purple-500 rounded-2xl p-5 flex flex-col justify-between gap-4 transition-colors cursor-pointer group"
                >
                  <div className="space-y-3">
                    <div
                      className={`w-10 h-10 rounded-xl flex items-center justify-center ${
                        mod.accent === 'blue'
                          ? 'bg-blue-50 dark:bg-blue-950/50 text-blue-600 dark:text-blue-400'
                          : 'bg-purple-50 dark:bg-purple-950/50 text-purple-600 dark:text-purple-400'
                      }`}
                    >
                      <Icon className="w-5 h-5" />
                    </div>
                    <div className="space-y-1">
                      <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                        {mod.title}
                      </h3>
                      <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                        {mod.description}
                      </p>
                    </div>
                  </div>

                  <div
                    className={`inline-flex items-center gap-1.5 text-xs font-semibold ${
                      mod.accent === 'blue'
                        ? 'text-blue-700 dark:text-blue-400'
                        : 'text-purple-700 dark:text-purple-400'
                    }`}
                  >
                    <span>{mod.cta}</span>
                    <ArrowRight className="w-3.5 h-3.5 group-hover:translate-x-0.5 transition-transform" />
                  </div>
                </button>
              );
            })}
          </section>

          {/* Active Saved Projects Snapshot */}
          {savedProjects.length > 0 && (
            <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <FolderKanban className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                  <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                    Continue Your Active Projects
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveSection('saved')}
                  className="text-xs font-semibold text-purple-700 dark:text-purple-400 hover:underline cursor-pointer"
                >
                  View All ({savedProjects.length})
                </button>
              </div>

              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {savedProjects.slice(0, 3).map((proj) => {
                  const totalTasks = proj.roadmap
                    ? proj.roadmap.weeks.reduce((sum, w) => sum + w.tasks.length, 0)
                    : 0;
                  const doneTasks = (proj.completedTaskIds || []).length;
                  const pct = totalTasks > 0 ? Math.round((doneTasks / totalTasks) * 100) : 0;

                  return (
                    <div
                      key={proj.id}
                      className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="min-w-0 space-y-1">
                        <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                          {proj.title}
                        </p>
                        <div className="flex flex-wrap items-center gap-x-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                          <span>{proj.domain}</span>
                          <span aria-hidden="true">·</span>
                          <span>{proj.status}</span>
                          {totalTasks > 0 && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="inline-flex items-center gap-1 text-blue-700 dark:text-blue-400 font-medium">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                {doneTasks}/{totalTasks} tasks ({pct}%)
                              </span>
                            </>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleOpenRoadmap(proj)}
                          className="px-3 py-1.5 rounded-lg text-xs font-medium bg-blue-600 hover:bg-blue-700 text-white cursor-pointer whitespace-nowrap"
                        >
                          Roadmap
                        </button>
                        <button
                          type="button"
                          onClick={() => handleAskGuide(proj)}
                          className="px-3 py-1.5 rounded-lg text-xs font-medium bg-purple-600 hover:bg-purple-700 text-white cursor-pointer whitespace-nowrap"
                        >
                          Ask Guide
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}
        </div>
      )}

      {/* SECTION 2: HACKATHON FINDER */}
      {activeSection === 'hackathons' && (
        <HackathonFinder
          savedHackathons={savedHackathons}
          onToggleSaveHackathon={handleToggleSaveHackathon}
        />
      )}

      {/* SECTION 3: AI PROJECT RECOMMENDATIONS */}
      {activeSection === 'recommendations' && (
        <ProjectRecommender
          defaultBranch={user?.branch || user?.course || ''}
          defaultSemester={user?.studyYear || '5th Semester'}
          defaultSkills={user?.skills || []}
          savedProjects={savedProjects}
          recommendationHistory={recommendationHistory}
          onRecordRecommendationBatch={handleRecordRecommendationBatch}
          onToggleSaveProject={handleToggleSaveProject}
          onOpenRoadmap={handleOpenRoadmap}
          onAskGuide={handleAskGuide}
        />
      )}

      {/* SECTION 4: INNOVATIVE PROJECT GENERATOR */}
      {activeSection === 'ideas' && (
        <InnovativeIdeaGenerator
          savedProjects={savedProjects}
          onToggleSaveProject={handleToggleSaveProject}
          onOpenRoadmap={handleOpenRoadmap}
          onAskGuide={handleAskGuide}
        />
      )}

      {/* SECTION 5: AI PROJECT GUIDE CHATBOT */}
      {activeSection === 'guide' && (
        <ProjectGuideChat
          studentName={user?.name || 'Student'}
          studentBranch={user?.branch || user?.course || 'Engineering'}
          studentSemester={user?.studyYear || 'College'}
          studentSkills={user?.skills || []}
          savedProjects={savedProjects}
          activeProject={selectedProjectForTools}
          onSelectActiveProject={setSelectedProjectForTools}
        />
      )}

      {/* SECTION 6: PROJECT LEARNING ROADMAP */}
      {activeSection === 'roadmap' && (
        <ProjectRoadmapBuilder
          savedProjects={savedProjects}
          selectedProject={selectedProjectForTools}
          onSaveRoadmapToProject={handleSaveRoadmapToProject}
          onToggleTaskComplete={handleToggleTaskComplete}
        />
      )}

      {/* SECTION 7: SAVE & TRACK */}
      {activeSection === 'saved' && (
        <SavedTracker
          savedProjects={savedProjects}
          savedHackathons={savedHackathons}
          recommendationHistory={recommendationHistory}
          onUpdateProjectStatus={handleUpdateProjectStatus}
          onToggleTaskComplete={handleToggleTaskComplete}
          onRemoveProject={handleRemoveProject}
          onRemoveHackathon={handleRemoveHackathon}
          onSaveProjectFromHistory={handleToggleSaveProject}
          onOpenRoadmap={handleOpenRoadmap}
          onAskGuide={handleAskGuide}
          onNavigateSection={(sec) => setActiveSection(sec)}
        />
      )}
    </div>
  );
};
