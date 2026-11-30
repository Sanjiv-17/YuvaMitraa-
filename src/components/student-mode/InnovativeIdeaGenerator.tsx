import React, { useState, useRef } from 'react';
import {
  Brain,
  Shield,
  HeartPulse,
  Sprout,
  Building2,
  Leaf,
  BookOpen,
  Cpu,
  Lightbulb,
  Loader2,
  AlertCircle,
  RefreshCw,
} from 'lucide-react';
import {
  InnovativeDomain,
  ProjectDifficulty,
  ProjectTeamMode,
  SavedStudentProject,
  StudentProjectIdea,
} from '../../types/studentMode';
import { generateInnovativeProjectIdeas } from '../../services/studentModeApi';
import { ProjectDetailCard } from './ProjectDetailCard';

const INNOVATIVE_DOMAINS: {
  id: InnovativeDomain;
  label: string;
  subtitle: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  { id: 'AI & Machine Learning', label: 'AI & Machine Learning', subtitle: 'Edge models, multimodal agents, trustworthy AI', icon: Brain },
  { id: 'Cybersecurity', label: 'Cybersecurity', subtitle: 'Threat detection, privacy, zero-trust tooling', icon: Shield },
  { id: 'Healthcare', label: 'Healthcare', subtitle: 'Rural diagnostics, assistive care, clinical ops', icon: HeartPulse },
  { id: 'Agriculture', label: 'Agriculture', subtitle: 'Precision irrigation, soil analytics, cold-chain', icon: Sprout },
  { id: 'Smart Cities', label: 'Smart Cities', subtitle: 'Civic mobility, energy grids, emergency response', icon: Building2 },
  { id: 'Environmental Protection', label: 'Environmental Protection', subtitle: 'Air/water sensing, waste circularity, climate', icon: Leaf },
  { id: 'Education', label: 'Education', subtitle: 'Vernacular STEM, adaptive labs, accessibility', icon: BookOpen },
  { id: 'IoT & Robotics', label: 'IoT & Robotics', subtitle: 'Autonomous bots, low-power sensor meshes', icon: Cpu },
];

interface InnovativeIdeaGeneratorProps {
  savedProjects: SavedStudentProject[];
  onToggleSaveProject: (project: StudentProjectIdea) => void;
  onOpenRoadmap: (project: StudentProjectIdea) => void;
  onAskGuide: (project: StudentProjectIdea) => void;
}

export const InnovativeIdeaGenerator: React.FC<InnovativeIdeaGeneratorProps> = ({
  savedProjects,
  onToggleSaveProject,
  onOpenRoadmap,
  onAskGuide,
}) => {
  const [selectedDomain, setSelectedDomain] = useState<InnovativeDomain>('AI & Machine Learning');
  const [difficultyLevel, setDifficultyLevel] = useState<ProjectDifficulty>('Intermediate');
  const [teamMode, setTeamMode] = useState<ProjectTeamMode>('Team');
  const [customFocus, setCustomFocus] = useState('');
  const [ideas, setIdeas] = useState<StudentProjectIdea[]>([]);
  const [seenTitlesByDomain, setSeenTitlesByDomain] = useState<Record<string, string[]>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inflightRef = useRef(false);

  const savedTitles = new Set(savedProjects.map((p) => p.title.toLowerCase()));

  const handleGenerate = async (targetDomain?: InnovativeDomain) => {
    if (inflightRef.current) return;
    const domain = targetDomain ?? selectedDomain;
    if (targetDomain) setSelectedDomain(targetDomain);

    inflightRef.current = true;
    setLoading(true);
    setError(null);

    const excludeTitles = (seenTitlesByDomain[domain] || []).slice(-24);

    try {
      const freshIdeas = await generateInnovativeProjectIdeas({
        domain,
        customFocus: customFocus.trim() || undefined,
        difficultyLevel,
        teamMode,
        excludeTitles,
      });
      setIdeas(freshIdeas);
      setSeenTitlesByDomain((prev) => ({
        ...prev,
        [domain]: [...(prev[domain] || []), ...freshIdeas.map((i) => i.title)].slice(-30),
      }));
    } catch (err: any) {
      setError(err?.message || 'Unable to generate innovative project ideas right now.');
    } finally {
      setLoading(false);
      inflightRef.current = false;
    }
  };

  return (
    <div className="space-y-6">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-5">
        <div className="space-y-1">
          <h2 className="text-xl font-semibold text-slate-900 dark:text-white">
            Innovative Project Idea Generator
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Generate original, non-cliché, competition-grade project concepts across 8 high-impact engineering domains.
          </p>
        </div>

        {/* 8 Domain Selector Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {INNOVATIVE_DOMAINS.map((dom) => {
            const Icon = dom.icon;
            const active = selectedDomain === dom.id;
            return (
              <button
                key={dom.id}
                type="button"
                onClick={() => setSelectedDomain(dom.id)}
                className={`text-left p-3.5 rounded-xl border transition-all cursor-pointer ${
                  active
                    ? 'bg-blue-50 dark:bg-blue-950/40 border-blue-500 dark:border-blue-500'
                    : 'bg-slate-50/70 dark:bg-slate-800/50 border-slate-200 dark:border-slate-700 hover:border-purple-400'
                }`}
              >
                <div className="flex items-center gap-2.5">
                  <div
                    className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                      active
                        ? 'bg-blue-600 text-white'
                        : 'bg-white dark:bg-slate-900 text-purple-600 dark:text-purple-400 border border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <p className={`text-xs font-semibold truncate ${active ? 'text-blue-900 dark:text-blue-200' : 'text-slate-900 dark:text-white'}`}>
                      {dom.label}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                      {dom.subtitle}
                    </p>
                  </div>
                </div>
              </button>
            );
          })}
        </div>

        {/* Constraints & Generate Action */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 pt-2 border-t border-slate-100 dark:border-slate-800 items-end">
          <div className="lg:col-span-5 space-y-1.5">
            <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Optional Theme or Constraint
            </label>
            <input
              type="text"
              value={customFocus}
              onChange={(e) => setCustomFocus(e.target.value)}
              placeholder="e.g., Under ₹2,500 hardware, works offline, campus safety..."
              className="w-full px-3.5 py-2.5 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-purple-500"
            />
          </div>

          <div className="lg:col-span-3 space-y-1.5">
            <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Complexity
            </label>
            <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl">
              {(['Beginner', 'Intermediate', 'Advanced'] as ProjectDifficulty[]).map((lvl) => (
                <button
                  key={lvl}
                  type="button"
                  onClick={() => setDifficultyLevel(lvl)}
                  className={`py-2 rounded-lg text-[11px] font-medium transition-colors cursor-pointer ${
                    difficultyLevel === lvl
                      ? 'bg-white dark:bg-slate-900 text-blue-700 dark:text-blue-400 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {lvl.slice(0, 5) === 'Inter' ? 'Mid' : lvl}
                </button>
              ))}
            </div>
          </div>

          <div className="lg:col-span-2 space-y-1.5">
            <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Format
            </label>
            <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl">
              {(['Individual', 'Team'] as ProjectTeamMode[]).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setTeamMode(m)}
                  className={`py-2 rounded-lg text-[11px] font-medium transition-colors cursor-pointer ${
                    teamMode === m
                      ? 'bg-white dark:bg-slate-900 text-purple-700 dark:text-purple-300 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {m === 'Individual' ? 'Solo' : 'Team'}
                </button>
              ))}
            </div>
          </div>

          <div className="lg:col-span-2">
            <button
              type="button"
              onClick={() => handleGenerate()}
              disabled={loading}
              className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl text-sm font-semibold bg-gradient-to-r from-purple-600 to-blue-600 hover:from-purple-700 hover:to-blue-700 text-white disabled:opacity-60 transition-all cursor-pointer whitespace-nowrap"
            >
              {loading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Generating...</span>
                </>
              ) : (
                <>
                  <Lightbulb className="w-4 h-4" />
                  <span>Generate Ideas</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>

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

      {ideas.length > 0 && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                Unique {selectedDomain} Concepts
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Filtered to avoid common college clichés and previously generated titles.
              </p>
            </div>
            <button
              type="button"
              onClick={() => handleGenerate()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-purple-400 hover:text-purple-700 disabled:opacity-50 cursor-pointer self-start sm:self-center"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Generate More Unique Ideas</span>
            </button>
          </div>

          <div className="space-y-4">
            {ideas.map((idea, idx) => (
              <ProjectDetailCard
                key={idea.id}
                project={idea}
                index={idx}
                isSaved={savedTitles.has(idea.title.toLowerCase())}
                onToggleSave={onToggleSaveProject}
                onOpenRoadmap={onOpenRoadmap}
                onAskGuide={onAskGuide}
                defaultExpanded={idx === 0}
              />
            ))}
          </div>
        </div>
      )}

      {!loading && ideas.length === 0 && !error && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-8 text-center space-y-3">
          <div className="w-11 h-11 rounded-xl bg-purple-50 dark:bg-purple-950/50 text-purple-600 dark:text-purple-400 flex items-center justify-center mx-auto">
            <Lightbulb className="w-5 h-5" />
          </div>
          <h3 className="text-base font-semibold text-slate-900 dark:text-white">
            Select a domain and generate fresh ideas
          </h3>
          <p className="text-sm text-slate-600 dark:text-slate-400 max-w-md mx-auto">
            Each generation creates original, hackathon-ready engineering concepts with complete abstracts, architectures, and implementation steps.
          </p>
        </div>
      )}
    </div>
  );
};
