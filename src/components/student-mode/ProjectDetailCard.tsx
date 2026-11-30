import React, { useState } from 'react';
import {
  Bookmark,
  BookmarkCheck,
  ChevronDown,
  ChevronUp,
  Map,
  MessageSquare,
  Clock,
  Lightbulb,
  CheckCircle2,
  Layers,
  Target,
  Wrench,
  Globe,
} from 'lucide-react';
import { StudentProjectIdea } from '../../types/studentMode';

interface ProjectDetailCardProps {
  project: StudentProjectIdea;
  index?: number;
  isSaved: boolean;
  onToggleSave: (project: StudentProjectIdea) => void;
  onOpenRoadmap: (project: StudentProjectIdea) => void;
  onAskGuide: (project: StudentProjectIdea) => void;
  defaultExpanded?: boolean;
}

export const ProjectDetailCard: React.FC<ProjectDetailCardProps> = ({
  project,
  index,
  isSaved,
  onToggleSave,
  onOpenRoadmap,
  onAskGuide,
  defaultExpanded = false,
}) => {
  const [expanded, setExpanded] = useState(defaultExpanded);

  return (
    <article className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 transition-colors">
      {/* Header Row */}
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
            {typeof index === 'number' && (
              <span className="font-semibold text-blue-700 dark:text-blue-400 tabular-nums">
                {String(index + 1).padStart(2, '0')}.
              </span>
            )}
            <span className="font-medium text-purple-700 dark:text-purple-400">{project.domain}</span>
            <span aria-hidden="true">·</span>
            <span>{project.difficulty}</span>
            <span aria-hidden="true">·</span>
            <span>{project.teamMode} Project</span>
            <span aria-hidden="true">·</span>
            <span className="inline-flex items-center gap-1 tabular-nums">
              <Clock className="w-3.5 h-3.5 text-slate-400" />
              {project.estimatedTime}
            </span>
          </div>

          <h3 className="text-lg font-semibold text-slate-900 dark:text-white leading-snug">
            {project.title}
          </h3>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => onToggleSave(project)}
            className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              isSaved
                ? 'bg-purple-50 dark:bg-purple-950/50 border-purple-200 dark:border-purple-800 text-purple-700 dark:text-purple-300'
                : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-purple-300 hover:text-purple-700 dark:hover:text-purple-300'
            }`}
          >
            {isSaved ? <BookmarkCheck className="w-3.5 h-3.5" /> : <Bookmark className="w-3.5 h-3.5" />}
            <span>{isSaved ? 'Saved' : 'Save Project'}</span>
          </button>

          <button
            type="button"
            onClick={() => onOpenRoadmap(project)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-blue-600 hover:bg-blue-700 text-white transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Map className="w-3.5 h-3.5" />
            <span>Roadmap</span>
          </button>

          <button
            type="button"
            onClick={() => onAskGuide(project)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-purple-600 hover:bg-purple-700 text-white transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <MessageSquare className="w-3.5 h-3.5" />
            <span>Ask Guide</span>
          </button>
        </div>
      </div>

      {/* Core Overview (Always Visible) */}
      <div className="mt-4 pt-4 border-t border-slate-100 dark:border-slate-800 grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="space-y-1.5">
          <h4 className="text-xs font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
            <Target className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
            Problem Statement
          </h4>
          <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
            {project.problemStatement}
          </p>
        </div>

        <div className="space-y-1.5">
          <h4 className="text-xs font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
            <Lightbulb className="w-3.5 h-3.5 text-purple-600 dark:text-purple-400" />
            Innovation &amp; Uniqueness
          </h4>
          <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
            {project.innovationAndUniqueness}
          </p>
        </div>
      </div>

      {/* Tech Stack & Skills Quick Line */}
      <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
          <span className="font-semibold text-slate-800 dark:text-slate-100">Tech &amp; Tools: </span>
          {project.technologiesAndTools.join(' · ')}
        </div>

        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700 dark:text-blue-400 hover:text-purple-700 dark:hover:text-purple-300 cursor-pointer whitespace-nowrap shrink-0 self-start sm:self-center"
        >
          <span>{expanded ? 'Hide Full Specification' : 'View Full Blueprint (Abstract, Steps & Results)'}</span>
          {expanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
        </button>
      </div>

      {/* Expanded Complete 11-Field Engineering Specification */}
      {expanded && (
        <div className="mt-5 pt-5 border-t border-slate-200 dark:border-slate-800 space-y-5">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="space-y-1.5">
              <h4 className="text-xs font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                <Layers className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                Abstract
              </h4>
              <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                {project.abstract}
              </p>
            </div>

            <div className="space-y-1.5">
              <h4 className="text-xs font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                <Wrench className="w-3.5 h-3.5 text-purple-600 dark:text-purple-400" />
                Proposed Solution
              </h4>
              <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                {project.proposedSolution}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 pt-4 border-t border-slate-100 dark:border-slate-800">
            <div className="space-y-2">
              <h4 className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                Implementation Steps
              </h4>
              <ol className="space-y-1.5 text-sm text-slate-600 dark:text-slate-300">
                {project.implementationSteps.map((step, i) => (
                  <li key={i} className="flex items-start gap-2.5">
                    <span className="text-xs font-semibold text-blue-700 dark:text-blue-400 tabular-nums mt-0.5 shrink-0">
                      {i + 1}.
                    </span>
                    <span className="leading-relaxed">{step}</span>
                  </li>
                ))}
              </ol>
            </div>

            <div className="space-y-4">
              <div className="space-y-1.5">
                <h4 className="text-xs font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                  Expected Results
                </h4>
                <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                  {project.expectedResults}
                </p>
              </div>

              <div className="space-y-1.5">
                <h4 className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  Required Skills
                </h4>
                <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                  {project.requiredSkills.join(' · ')}
                </p>
              </div>

              <div className="space-y-1.5">
                <h4 className="text-xs font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                  <Globe className="w-3.5 h-3.5 text-purple-600 dark:text-purple-400" />
                  Real-World Applications
                </h4>
                <ul className="space-y-1 text-sm text-slate-600 dark:text-slate-300">
                  {project.realWorldApplications.map((app, i) => (
                    <li key={i} className="flex items-start gap-2">
                      <span className="text-purple-600 dark:text-purple-400 mt-1">•</span>
                      <span>{app}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        </div>
      )}
    </article>
  );
};
