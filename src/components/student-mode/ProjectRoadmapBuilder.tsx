import React, { useState, useEffect, useRef } from 'react';
import {
  Map,
  Loader2,
  CheckCircle2,
  Circle,
  Clock,
  BookOpen,
  AlertCircle,
  Sparkles,
  BookmarkCheck,
  Bookmark,
} from 'lucide-react';
import {
  ProjectDifficulty,
  ProjectLearningRoadmap,
  ProjectTeamMode,
  SavedStudentProject,
  StudentProjectIdea,
} from '../../types/studentMode';
import { generateProjectLearningRoadmap } from '../../services/studentModeApi';

interface ProjectRoadmapBuilderProps {
  savedProjects: SavedStudentProject[];
  selectedProject: StudentProjectIdea | null;
  onSaveRoadmapToProject: (project: StudentProjectIdea, roadmap: ProjectLearningRoadmap) => void;
  onToggleTaskComplete: (projectTitle: string, taskId: string) => void;
}

export const ProjectRoadmapBuilder: React.FC<ProjectRoadmapBuilderProps> = ({
  savedProjects,
  selectedProject,
  onSaveRoadmapToProject,
  onToggleTaskComplete,
}) => {
  const [projectTitle, setProjectTitle] = useState(selectedProject?.title || '');
  const [domain, setDomain] = useState(selectedProject?.domain || 'AI & Machine Learning');
  const [difficulty, setDifficulty] = useState<ProjectDifficulty>(selectedProject?.difficulty || 'Beginner');
  const [teamMode, setTeamMode] = useState<ProjectTeamMode>(selectedProject?.teamMode || 'Team');
  const [techInput, setTechInput] = useState(
    selectedProject?.technologiesAndTools?.join(', ') || ''
  );

  const [activeRoadmap, setActiveRoadmap] = useState<ProjectLearningRoadmap | null>(null);
  const [localCompletedIds, setLocalCompletedIds] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inflightRef = useRef(false);

  const matchingSavedProject = savedProjects.find(
    (p) => p.title.toLowerCase() === (activeRoadmap?.projectTitle || projectTitle).trim().toLowerCase()
  );

  // Sync whenever user clicks "Roadmap" from a project card
  useEffect(() => {
    if (!selectedProject) return;
    setProjectTitle(selectedProject.title);
    setDomain(selectedProject.domain || 'Engineering');
    setDifficulty(selectedProject.difficulty || 'Intermediate');
    setTeamMode(selectedProject.teamMode || 'Team');
    setTechInput((selectedProject.technologiesAndTools || []).join(', '));

    const existing = savedProjects.find(
      (p) => p.title.toLowerCase() === selectedProject.title.toLowerCase()
    );
    if (existing?.roadmap) {
      setActiveRoadmap(existing.roadmap);
    } else {
      setActiveRoadmap(null);
    }
  }, [selectedProject, savedProjects]);

  const completedTaskIds = matchingSavedProject
    ? matchingSavedProject.completedTaskIds || []
    : localCompletedIds;

  const handleGenerate = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!projectTitle.trim() || inflightRef.current) return;

    inflightRef.current = true;
    setLoading(true);
    setError(null);

    const technologiesAndTools = techInput
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    try {
      const roadmap = await generateProjectLearningRoadmap({
        projectTitle: projectTitle.trim(),
        domain: domain.trim() || 'Engineering',
        difficulty,
        teamMode,
        technologiesAndTools,
        problemStatement: selectedProject?.title === projectTitle.trim() ? selectedProject.problemStatement : undefined,
        proposedSolution: selectedProject?.title === projectTitle.trim() ? selectedProject.proposedSolution : undefined,
      });
      setActiveRoadmap(roadmap);

      // Automatically attach roadmap if this project is already saved
      if (matchingSavedProject) {
        onSaveRoadmapToProject(matchingSavedProject, roadmap);
      } else if (selectedProject && selectedProject.title.toLowerCase() === projectTitle.trim().toLowerCase()) {
        onSaveRoadmapToProject(selectedProject, roadmap);
      }
    } catch (err: any) {
      setError(err?.message || 'Unable to generate project learning roadmap.');
    } finally {
      setLoading(false);
      inflightRef.current = false;
    }
  };

  const handleSaveCustomRoadmapProject = () => {
    if (!activeRoadmap) return;
    const baseProject: StudentProjectIdea =
      selectedProject && selectedProject.title.toLowerCase() === activeRoadmap.projectTitle.toLowerCase()
        ? selectedProject
        : {
            id: `custom-proj-${Date.now()}`,
            title: activeRoadmap.projectTitle,
            domain: domain || 'Engineering',
            difficulty: activeRoadmap.complexity,
            teamMode,
            problemStatement: activeRoadmap.overview,
            abstract: activeRoadmap.overview,
            proposedSolution: activeRoadmap.overview,
            technologiesAndTools: techInput.split(',').map((s) => s.trim()).filter(Boolean),
            requiredSkills: techInput.split(',').map((s) => s.trim()).filter(Boolean),
            implementationSteps: activeRoadmap.weeks.map((w) => `Week ${w.weekNumber}: ${w.title}`),
            expectedResults: activeRoadmap.milestones.join('; '),
            estimatedTime: `${activeRoadmap.totalWeeks} weeks`,
            realWorldApplications: ['College Mini-Project / Capstone', 'Hackathon Prototype'],
            innovationAndUniqueness: 'Structured milestone-driven prototype',
          };
    onSaveRoadmapToProject(baseProject, activeRoadmap);
  };

  const handleToggleTask = (taskId: string) => {
    if (matchingSavedProject) {
      onToggleTaskComplete(matchingSavedProject.title, taskId);
    } else {
      setLocalCompletedIds((prev) =>
        prev.includes(taskId) ? prev.filter((id) => id !== taskId) : [...prev, taskId]
      );
    }
  };

  const totalTasks = activeRoadmap
    ? activeRoadmap.weeks.reduce((sum, w) => sum + (w.tasks?.length || 0), 0)
    : 0;
  const completedCount = activeRoadmap
    ? activeRoadmap.weeks.reduce(
        (sum, w) => sum + w.tasks.filter((t) => completedTaskIds.includes(t.id)).length,
        0
      )
    : 0;
  const progressPct = totalTasks > 0 ? Math.round((completedCount / totalTasks) * 100) : 0;

  return (
    <div className="space-y-6">
      {/* Configuration Card */}
      <form
        onSubmit={handleGenerate}
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-5"
      >
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="space-y-1">
            <h2 className="text-xl font-semibold text-slate-900 dark:text-white">
              Project Learning &amp; Build Roadmap
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-400">
              Generate an adaptive week-by-week plan (4 weeks for Beginner, 6 weeks for Intermediate, 8 weeks for Advanced) and track every completed task.
            </p>
          </div>

          {savedProjects.length > 0 && (
            <select
              value={matchingSavedProject?.title || ''}
              onChange={(e) => {
                const found = savedProjects.find((p) => p.title === e.target.value);
                if (!found) return;
                setProjectTitle(found.title);
                setDomain(found.domain);
                setDifficulty(found.difficulty);
                setTeamMode(found.teamMode);
                setTechInput(found.technologiesAndTools.join(', '));
                setActiveRoadmap(found.roadmap || null);
              }}
              aria-label="Load saved project"
              className="px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-800 dark:text-slate-200 max-w-xs"
            >
              <option value="">Load from Saved Projects...</option>
              {savedProjects.map((p) => (
                <option key={p.id} value={p.title}>
                  {p.title}
                </option>
              ))}
            </select>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="md:col-span-2 space-y-1.5">
            <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Project Title
            </label>
            <input
              type="text"
              required
              value={projectTitle}
              onChange={(e) => setProjectTitle(e.target.value)}
              placeholder="Enter or pick a project title..."
              className="w-full px-3.5 py-2.5 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-blue-500"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Complexity &amp; Schedule
            </label>
            <select
              value={difficulty}
              onChange={(e) => setDifficulty(e.target.value as ProjectDifficulty)}
              className="w-full px-3.5 py-2.5 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white focus:outline-none focus:border-blue-500"
            >
              <option value="Beginner">Beginner (4 Weeks)</option>
              <option value="Intermediate">Intermediate (6 Weeks)</option>
              <option value="Advanced">Advanced (8 Weeks)</option>
            </select>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Domain
            </label>
            <input
              type="text"
              value={domain}
              onChange={(e) => setDomain(e.target.value)}
              placeholder="e.g., AI & Machine Learning"
              className="w-full px-3.5 py-2.5 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white focus:outline-none focus:border-blue-500"
            />
          </div>
        </div>

        <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-end">
          <div className="flex-1 space-y-1.5">
            <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Technologies &amp; Tools (comma-separated, optional)
            </label>
            <input
              type="text"
              value={techInput}
              onChange={(e) => setTechInput(e.target.value)}
              placeholder="e.g., React, FastAPI, PostgreSQL, PyTorch, ESP32"
              className="w-full px-3.5 py-2.5 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-blue-500"
            />
          </div>

          <button
            type="submit"
            disabled={loading || !projectTitle.trim()}
            className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl text-sm font-semibold bg-gradient-to-r from-blue-600 to-purple-600 hover:from-blue-700 hover:to-purple-700 text-white disabled:opacity-50 transition-all cursor-pointer whitespace-nowrap shrink-0"
          >
            {loading ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Building Roadmap...</span>
              </>
            ) : (
              <>
                <Sparkles className="w-4 h-4" />
                <span>Generate Roadmap</span>
              </>
            )}
          </button>
        </div>
      </form>

      {error && (
        <div className="bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900 rounded-xl p-4 flex items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-sm text-rose-800 dark:text-rose-200">
            <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={() => handleGenerate()}
            className="px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-rose-600 text-white hover:bg-rose-700 cursor-pointer shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {/* Active Roadmap Output */}
      {activeRoadmap && (
        <div className="space-y-5">
          {/* Progress Overview */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-x-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  <span className="font-semibold text-blue-700 dark:text-blue-400">
                    {activeRoadmap.totalWeeks}-Week Plan
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="font-medium text-purple-700 dark:text-purple-400">
                    {activeRoadmap.complexity}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {completedCount}/{totalTasks} Tasks Completed ({progressPct}%)
                  </span>
                </div>
                <h3 className="text-lg font-semibold text-slate-900 dark:text-white">
                  {activeRoadmap.projectTitle}
                </h3>
                <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                  {activeRoadmap.overview}
                </p>
              </div>

              <button
                type="button"
                onClick={handleSaveCustomRoadmapProject}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  matchingSavedProject
                    ? 'bg-purple-50 dark:bg-purple-950/50 border-purple-200 dark:border-purple-800 text-purple-700 dark:text-purple-300'
                    : 'bg-blue-600 hover:bg-blue-700 border-blue-600 text-white'
                }`}
              >
                {matchingSavedProject ? <BookmarkCheck className="w-3.5 h-3.5" /> : <Bookmark className="w-3.5 h-3.5" />}
                <span>{matchingSavedProject ? 'Saved & Syncing Progress' : 'Save Project & Track'}</span>
              </button>
            </div>

            {/* Progress Bar */}
            <div className="space-y-1.5">
              <div className="h-2.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-blue-600 to-purple-600 transition-all duration-300"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
              {activeRoadmap.milestones.length > 0 && (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  <span className="font-medium text-slate-700 dark:text-slate-300">Key Milestones: </span>
                  {activeRoadmap.milestones.join(' · ')}
                </p>
              )}
            </div>
          </div>

          {/* Week-by-Week Breakdown */}
          <div className="space-y-4">
            {activeRoadmap.weeks.map((week) => {
              const weekDone = week.tasks.filter((t) => completedTaskIds.includes(t.id)).length;
              return (
                <section
                  key={week.weekNumber}
                  className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-4"
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-100 dark:border-slate-800">
                    <div className="space-y-0.5">
                      <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                        <span className="font-semibold text-blue-700 dark:text-blue-400">
                          Week {week.weekNumber}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-medium text-purple-700 dark:text-purple-400">
                          {week.phase}
                        </span>
                      </div>
                      <h4 className="text-base font-semibold text-slate-900 dark:text-white">
                        {week.title}
                      </h4>
                    </div>
                    <span className="text-xs font-medium text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                      {weekDone}/{week.tasks.length} done
                    </span>
                  </div>

                  <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                    {week.summary}
                  </p>

                  {/* Checkable Tasks */}
                  <div className="space-y-2">
                    {week.tasks.map((task) => {
                      const done = completedTaskIds.includes(task.id);
                      return (
                        <button
                          key={task.id}
                          type="button"
                          onClick={() => handleToggleTask(task.id)}
                          className={`w-full text-left p-3.5 rounded-xl border flex items-start gap-3 transition-colors cursor-pointer ${
                            done
                              ? 'bg-blue-50/60 dark:bg-blue-950/20 border-blue-200 dark:border-blue-900'
                              : 'bg-slate-50/70 dark:bg-slate-800/40 border-slate-200 dark:border-slate-800 hover:border-purple-300'
                          }`}
                        >
                          {done ? (
                            <CheckCircle2 className="w-5 h-5 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
                          ) : (
                            <Circle className="w-5 h-5 text-slate-400 shrink-0 mt-0.5" />
                          )}
                          <div className="flex-1 min-w-0">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span
                                className={`text-sm font-medium ${
                                  done
                                    ? 'line-through text-slate-500 dark:text-slate-400'
                                    : 'text-slate-900 dark:text-white'
                                }`}
                              >
                                {task.title}
                              </span>
                              <span className="inline-flex items-center gap-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                                <Clock className="w-3.5 h-3.5" />
                                {task.estimatedHours}h
                              </span>
                            </div>
                            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                              Deliverable: {task.deliverable}
                            </p>
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  {/* Learning Resources */}
                  {week.resources.length > 0 && (
                    <div className="pt-2 flex items-start gap-2 text-xs text-slate-600 dark:text-slate-400">
                      <BookOpen className="w-3.5 h-3.5 text-purple-600 dark:text-purple-400 mt-0.5 shrink-0" />
                      <span>
                        <strong className="text-slate-700 dark:text-slate-300">Recommended Study Topics: </strong>
                        {week.resources.join(' · ')}
                      </span>
                    </div>
                  )}
                </section>
              );
            })}
          </div>
        </div>
      )}

      {!loading && !activeRoadmap && !error && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-8 text-center space-y-3">
          <div className="w-11 h-11 rounded-xl bg-blue-50 dark:bg-blue-950/50 text-blue-600 dark:text-blue-400 flex items-center justify-center mx-auto">
            <Map className="w-5 h-5" />
          </div>
          <h3 className="text-base font-semibold text-slate-900 dark:text-white">
            Plan your build from Week 1 to final demo
          </h3>
          <p className="text-sm text-slate-600 dark:text-slate-400 max-w-md mx-auto">
            Pick one of your saved projects or type any engineering project above to generate a week-by-week learning and execution checklist.
          </p>
        </div>
      )}
    </div>
  );
};
