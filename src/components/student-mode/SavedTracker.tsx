import React, { useState } from 'react';
import {
  Bookmark,
  Trophy,
  History,
  Trash2,
  ExternalLink,
  Map,
  MessageSquare,
  CheckCircle2,
  Circle,
  FolderKanban,
} from 'lucide-react';
import {
  HackathonEvent,
  ProjectStatus,
  RecommendationHistoryEntry,
  SavedStudentProject,
  StudentProjectIdea,
} from '../../types/studentMode';

interface SavedTrackerProps {
  savedProjects: SavedStudentProject[];
  savedHackathons: HackathonEvent[];
  recommendationHistory: RecommendationHistoryEntry[];
  onUpdateProjectStatus: (projectId: string, status: ProjectStatus) => void;
  onToggleTaskComplete: (projectTitle: string, taskId: string) => void;
  onRemoveProject: (projectId: string) => void;
  onRemoveHackathon: (hackathonId: string) => void;
  onSaveProjectFromHistory: (project: StudentProjectIdea) => void;
  onOpenRoadmap: (project: StudentProjectIdea) => void;
  onAskGuide: (project: StudentProjectIdea) => void;
  onNavigateSection: (section: 'hackathons' | 'recommendations') => void;
}

export const SavedTracker: React.FC<SavedTrackerProps> = ({
  savedProjects,
  savedHackathons,
  recommendationHistory,
  onUpdateProjectStatus,
  onToggleTaskComplete,
  onRemoveProject,
  onRemoveHackathon,
  onSaveProjectFromHistory,
  onOpenRoadmap,
  onAskGuide,
  onNavigateSection,
}) => {
  const [subTab, setSubTab] = useState<'projects' | 'hackathons' | 'history'>('projects');
  const [statusFilter, setStatusFilter] = useState<'All' | ProjectStatus>('All');

  const savedTitles = new Set(savedProjects.map((p) => p.title.toLowerCase()));
  const filteredProjects =
    statusFilter === 'All'
      ? savedProjects
      : savedProjects.filter((p) => p.status === statusFilter);

  return (
    <div className="space-y-6">
      {/* Sub-navigation bar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-0.5">
          <h2 className="text-xl font-semibold text-slate-900 dark:text-white">
            Saved Workspace &amp; Progress Tracker
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Track project milestones, bookmarked hackathons, and all previously generated recommendations.
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl self-start sm:self-center">
          <button
            type="button"
            onClick={() => setSubTab('projects')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 tabular-nums ${
              subTab === 'projects'
                ? 'bg-white dark:bg-slate-900 text-blue-700 dark:text-blue-400 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <FolderKanban className="w-3.5 h-3.5" />
            <span>Projects ({savedProjects.length})</span>
          </button>

          <button
            type="button"
            onClick={() => setSubTab('hackathons')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 tabular-nums ${
              subTab === 'hackathons'
                ? 'bg-white dark:bg-slate-900 text-purple-700 dark:text-purple-400 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Trophy className="w-3.5 h-3.5" />
            <span>Hackathons ({savedHackathons.length})</span>
          </button>

          <button
            type="button"
            onClick={() => setSubTab('history')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 tabular-nums ${
              subTab === 'history'
                ? 'bg-white dark:bg-slate-900 text-blue-700 dark:text-blue-400 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <History className="w-3.5 h-3.5" />
            <span>History ({recommendationHistory.length})</span>
          </button>
        </div>
      </div>

      {/* SAVED PROJECTS TAB */}
      {subTab === 'projects' && (
        <div className="space-y-4">
          {savedProjects.length > 0 && (
            <div className="flex items-center gap-1.5 overflow-x-auto">
              {(['All', 'Planned', 'In Progress', 'Completed'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    statusFilter === st
                      ? 'bg-blue-600 text-white'
                      : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:border-blue-300'
                  }`}
                >
                  {st}
                </button>
              ))}
            </div>
          )}

          {filteredProjects.length === 0 ? (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-8 text-center space-y-3">
              <div className="w-11 h-11 rounded-xl bg-blue-50 dark:bg-blue-950/50 text-blue-600 dark:text-blue-400 flex items-center justify-center mx-auto">
                <Bookmark className="w-5 h-5" />
              </div>
              <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                {savedProjects.length === 0 ? 'No saved projects yet' : `No projects marked "${statusFilter}"`}
              </h3>
              <p className="text-sm text-slate-600 dark:text-slate-400 max-w-md mx-auto">
                Save any AI-recommended or generated engineering project to track its status and weekly build tasks here.
              </p>
              {savedProjects.length === 0 && (
                <button
                  type="button"
                  onClick={() => onNavigateSection('recommendations')}
                  className="px-4 py-2 rounded-lg text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white cursor-pointer"
                >
                  Get AI Project Recommendations
                </button>
              )}
            </div>
          ) : (
            <div className="space-y-4">
              {filteredProjects.map((project) => {
                const tasks = project.roadmap
                  ? project.roadmap.weeks.flatMap((w) => w.tasks)
                  : [];
                const completedSet = new Set(project.completedTaskIds || []);
                const doneCount = tasks.filter((t) => completedSet.has(t.id)).length;
                const pct = tasks.length > 0 ? Math.round((doneCount / tasks.length) * 100) : 0;

                return (
                  <article
                    key={project.id}
                    className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-4"
                  >
                    <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-x-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                          <span className="font-semibold text-purple-700 dark:text-purple-400">{project.domain}</span>
                          <span aria-hidden="true">·</span>
                          <span>{project.difficulty}</span>
                          <span aria-hidden="true">·</span>
                          <span>{project.estimatedTime}</span>
                          <span aria-hidden="true">·</span>
                          <span>Saved {new Date(project.savedAt).toLocaleDateString()}</span>
                        </div>
                        <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                          {project.title}
                        </h3>
                        <p className="text-sm text-slate-600 dark:text-slate-300 line-clamp-2">
                          {project.problemStatement}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <select
                          value={project.status}
                          onChange={(e) => onUpdateProjectStatus(project.id, e.target.value as ProjectStatus)}
                          aria-label="Project status"
                          className="px-3 py-2 text-xs font-medium bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-800 dark:text-slate-200"
                        >
                          <option value="Planned">Planned</option>
                          <option value="In Progress">In Progress</option>
                          <option value="Completed">Completed</option>
                        </select>

                        <button
                          type="button"
                          onClick={() => onOpenRoadmap(project)}
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-blue-600 hover:bg-blue-700 text-white cursor-pointer whitespace-nowrap"
                        >
                          <Map className="w-3.5 h-3.5" />
                          <span>{project.roadmap ? 'Open Roadmap' : 'Build Roadmap'}</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => onAskGuide(project)}
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-purple-600 hover:bg-purple-700 text-white cursor-pointer whitespace-nowrap"
                        >
                          <MessageSquare className="w-3.5 h-3.5" />
                          <span>Guide</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => onRemoveProject(project.id)}
                          aria-label="Remove saved project"
                          className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-rose-600 hover:border-rose-300 transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    {/* Task Progress Tracker */}
                    {tasks.length > 0 ? (
                      <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-3">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-medium text-slate-700 dark:text-slate-300">
                            Roadmap Progress
                          </span>
                          <span className="font-semibold text-blue-700 dark:text-blue-400 tabular-nums">
                            {doneCount}/{tasks.length} tasks ({pct}%)
                          </span>
                        </div>
                        <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                          <div
                            className="h-full rounded-full bg-gradient-to-r from-blue-600 to-purple-600 transition-all duration-300"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-2 pt-1">
                          {tasks.slice(0, 6).map((task) => {
                            const done = completedSet.has(task.id);
                            return (
                              <button
                                key={task.id}
                                type="button"
                                onClick={() => onToggleTaskComplete(project.title, task.id)}
                                className="flex items-center gap-2 text-left text-xs p-2 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors cursor-pointer"
                              >
                                {done ? (
                                  <CheckCircle2 className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                                ) : (
                                  <Circle className="w-4 h-4 text-slate-400 shrink-0" />
                                )}
                                <span className={`truncate ${done ? 'line-through text-slate-400' : 'text-slate-700 dark:text-slate-200'}`}>
                                  {task.title}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    ) : (
                      <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                        <span>Generate a learning roadmap to unlock interactive weekly task tracking for this project.</span>
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* SAVED HACKATHONS TAB */}
      {subTab === 'hackathons' && (
        <div>
          {savedHackathons.length === 0 ? (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-8 text-center space-y-3">
              <div className="w-11 h-11 rounded-xl bg-purple-50 dark:bg-purple-950/50 text-purple-600 dark:text-purple-400 flex items-center justify-center mx-auto">
                <Trophy className="w-5 h-5" />
              </div>
              <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                No saved hackathons yet
              </h3>
              <p className="text-sm text-slate-600 dark:text-slate-400 max-w-md mx-auto">
                Bookmark upcoming college, national, or international hackathons from Hackathon Finder to keep track of deadlines and registration links.
              </p>
              <button
                type="button"
                onClick={() => onNavigateSection('hackathons')}
                className="px-4 py-2 rounded-lg text-xs font-semibold bg-purple-600 hover:bg-purple-700 text-white cursor-pointer"
              >
                Explore Live Hackathons
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {savedHackathons.map((hack) => (
                <article
                  key={hack.id}
                  className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 flex flex-col justify-between gap-4"
                >
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="text-xs text-slate-500 dark:text-slate-400">
                        <span className="font-semibold text-blue-700 dark:text-blue-400">{hack.category}</span>
                        <span aria-hidden="true"> · </span>
                        <span>{hack.scope}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => onRemoveHackathon(hack.id)}
                        aria-label="Remove saved hackathon"
                        className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                    <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                      {hack.name}
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {hack.organizer} · {hack.date} · {hack.venue}
                    </p>
                    <p className="text-xs font-medium text-purple-700 dark:text-purple-300 tabular-nums">
                      Prize: {hack.prizeMoney}
                    </p>
                  </div>

                  <div className="flex items-center justify-between pt-3 border-t border-slate-100 dark:border-slate-800 text-xs">
                    <span className="text-slate-500 dark:text-slate-400 truncate pr-2">{hack.eligibility}</span>
                    {hack.registrationUrl && /^https?:\/\//i.test(hack.registrationUrl) && (
                      <a
                        href={hack.registrationUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg font-semibold bg-blue-600 hover:bg-blue-700 text-white shrink-0"
                      >
                        <span>Register</span>
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    )}
                  </div>
                </article>
              ))}
            </div>
          )}
        </div>
      )}

      {/* RECOMMENDATION HISTORY TAB */}
      {subTab === 'history' && (
        <div className="space-y-4">
          {recommendationHistory.length === 0 ? (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-8 text-center space-y-3">
              <div className="w-11 h-11 rounded-xl bg-blue-50 dark:bg-blue-950/50 text-blue-600 dark:text-blue-400 flex items-center justify-center mx-auto">
                <History className="w-5 h-5" />
              </div>
              <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                No recommendation history yet
              </h3>
              <p className="text-sm text-slate-600 dark:text-slate-400 max-w-md mx-auto">
                Every time you generate a personalized 5-project batch, it is saved here automatically so you can revisit any idea later.
              </p>
              <button
                type="button"
                onClick={() => onNavigateSection('recommendations')}
                className="px-4 py-2 rounded-lg text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white cursor-pointer"
              >
                Generate First Batch
              </button>
            </div>
          ) : (
            recommendationHistory.map((batch) => (
              <section
                key={batch.id}
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3"
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 pb-3 border-b border-slate-100 dark:border-slate-800">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                      {batch.inputs.interestedDomain} · {batch.inputs.difficultyLevel} · {batch.inputs.teamMode}
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {batch.inputs.branch} ({batch.inputs.semester}) · Skills: {batch.inputs.technicalSkills.join(', ') || 'General'}
                    </p>
                  </div>
                  <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                    {new Date(batch.createdAt).toLocaleString()}
                  </span>
                </div>

                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {batch.projects.map((proj) => {
                    const isSaved = savedTitles.has(proj.title.toLowerCase());
                    return (
                      <div key={proj.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-slate-900 dark:text-white">{proj.title}</p>
                          <p className="text-xs text-slate-500 dark:text-slate-400 line-clamp-1 mt-0.5">
                            {proj.problemStatement}
                          </p>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => onSaveProjectFromHistory(proj)}
                            className={`px-3 py-1.5 rounded-lg text-xs font-medium border cursor-pointer whitespace-nowrap ${
                              isSaved
                                ? 'bg-purple-50 dark:bg-purple-950/40 border-purple-200 dark:border-purple-800 text-purple-700 dark:text-purple-300'
                                : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-blue-400'
                            }`}
                          >
                            {isSaved ? 'Saved' : 'Save'}
                          </button>
                          <button
                            type="button"
                            onClick={() => onOpenRoadmap(proj)}
                            className="px-3 py-1.5 rounded-lg text-xs font-medium bg-blue-600 hover:bg-blue-700 text-white cursor-pointer whitespace-nowrap"
                          >
                            Roadmap
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            ))
          )}
        </div>
      )}
    </div>
  );
};
