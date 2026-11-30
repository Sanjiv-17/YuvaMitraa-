import React, { useState, useRef } from 'react';
import {
  Sparkles,
  Loader2,
  AlertCircle,
  History,
  Plus,
  X,
  RotateCcw,
} from 'lucide-react';
import {
  ProjectDifficulty,
  ProjectRecommendationInput,
  ProjectTeamMode,
  RecommendationHistoryEntry,
  SavedStudentProject,
  StudentProjectIdea,
} from '../../types/studentMode';
import { generateProjectRecommendations } from '../../services/studentModeApi';
import { ProjectDetailCard } from './ProjectDetailCard';

const BRANCH_OPTIONS = [
  'Computer Science & Engineering (CSE)',
  'Information Science / IT (ISE/IT)',
  'Artificial Intelligence & Data Science (AI/DS)',
  'Electronics & Communication (ECE)',
  'Electrical & Electronics (EEE)',
  'Mechanical Engineering',
  'Civil Engineering',
  'Biotechnology / Biomedical Engineering',
  'Robotics & Automation',
  'Aerospace Engineering',
];

const SEMESTER_OPTIONS = [
  '1st Semester',
  '2nd Semester',
  '3rd Semester',
  '4th Semester',
  '5th Semester',
  '6th Semester',
  '7th Semester',
  '8th Semester',
];

const PROGRAMMING_LEVELS = [
  'Beginner (Basic syntax & logic)',
  'Intermediate (Data structures, APIs & small apps)',
  'Proficient (Full-stack, ML pipelines or embedded systems)',
  'Advanced (Production systems & optimization)',
];

const DOMAIN_OPTIONS = [
  'AI & Machine Learning',
  'Cybersecurity',
  'Web & Full-Stack Development',
  'Data Science & Analytics',
  'IoT & Embedded Systems',
  'Robotics & Automation',
  'Healthcare Tech',
  'AgriTech & Rural Innovation',
  'Smart Cities & Mobility',
  'Climate & Environmental Tech',
  'EdTech & Accessibility',
  'FinTech & Blockchain',
];

interface ProjectRecommenderProps {
  defaultBranch: string;
  defaultSemester: string;
  defaultSkills: string[];
  savedProjects: SavedStudentProject[];
  recommendationHistory: RecommendationHistoryEntry[];
  onRecordRecommendationBatch: (entry: RecommendationHistoryEntry) => void;
  onToggleSaveProject: (project: StudentProjectIdea) => void;
  onOpenRoadmap: (project: StudentProjectIdea) => void;
  onAskGuide: (project: StudentProjectIdea) => void;
}

export const ProjectRecommender: React.FC<ProjectRecommenderProps> = ({
  defaultBranch,
  defaultSemester,
  defaultSkills,
  savedProjects,
  recommendationHistory,
  onRecordRecommendationBatch,
  onToggleSaveProject,
  onOpenRoadmap,
  onAskGuide,
}) => {
  const [branch, setBranch] = useState(defaultBranch || BRANCH_OPTIONS[0]);
  const [semester, setSemester] = useState(defaultSemester || '5th Semester');
  const [programmingKnowledge, setProgrammingKnowledge] = useState(PROGRAMMING_LEVELS[1]);
  const [skills, setSkills] = useState<string[]>(defaultSkills.length > 0 ? defaultSkills.slice(0, 12) : ['Python', 'JavaScript']);
  const [skillInput, setSkillInput] = useState('');
  const [interestedDomain, setInterestedDomain] = useState(DOMAIN_OPTIONS[0]);
  const [difficultyLevel, setDifficultyLevel] = useState<ProjectDifficulty>('Intermediate');
  const [teamMode, setTeamMode] = useState<ProjectTeamMode>('Team');

  const [recommendations, setRecommendations] = useState<StudentProjectIdea[]>(() =>
    recommendationHistory.length > 0 ? recommendationHistory[0].projects : []
  );
  const [activeBatchLabel, setActiveBatchLabel] = useState<string>(() =>
    recommendationHistory.length > 0
      ? `${recommendationHistory[0].inputs.interestedDomain} · ${recommendationHistory[0].inputs.difficultyLevel}`
      : ''
  );
  const [showHistory, setShowHistory] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inflightRef = useRef(false);

  const savedTitles = new Set(savedProjects.map((p) => p.title.toLowerCase()));

  const addSkill = () => {
    const clean = skillInput.trim();
    if (!clean) return;
    if (!skills.some((s) => s.toLowerCase() === clean.toLowerCase()) && skills.length < 18) {
      setSkills((prev) => [...prev, clean]);
    }
    setSkillInput('');
  };

  const removeSkill = (skill: string) => {
    setSkills((prev) => prev.filter((s) => s !== skill));
  };

  const handleGenerate = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (inflightRef.current) return;

    inflightRef.current = true;
    setLoading(true);
    setError(null);

    const inputs: ProjectRecommendationInput = {
      branch,
      semester,
      programmingKnowledge,
      technicalSkills: skills,
      interestedDomain,
      difficultyLevel,
      teamMode,
    };

    const previousTitles = [
      ...recommendations.map((r) => r.title),
      ...recommendationHistory.slice(0, 3).flatMap((h) => h.projects.map((p) => p.title)),
    ].slice(0, 20);

    try {
      const projects = await generateProjectRecommendations(inputs, previousTitles);
      setRecommendations(projects);
      setActiveBatchLabel(`${inputs.interestedDomain} · ${inputs.difficultyLevel} · ${inputs.teamMode}`);
      const batch: RecommendationHistoryEntry = {
        id: `batch-${Date.now()}`,
        createdAt: new Date().toISOString(),
        inputs,
        projects,
      };
      onRecordRecommendationBatch(batch);
    } catch (err: any) {
      setError(err?.message || 'Unable to generate recommendations. Please try again.');
    } finally {
      setLoading(false);
      inflightRef.current = false;
    }
  };

  return (
    <div className="space-y-6">
      {/* Intake Form */}
      <form
        onSubmit={handleGenerate}
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-5"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <h2 className="text-xl font-semibold text-slate-900 dark:text-white">
              Personalized AI Project Recommendations
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-400">
              Share your branch, semester, skills, and preferred domain to receive 5 complete competition-ready project blueprints.
            </p>
          </div>

          {recommendationHistory.length > 0 && (
            <button
              type="button"
              onClick={() => setShowHistory((prev) => !prev)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-purple-50 dark:hover:bg-purple-950/40 hover:text-purple-700 dark:hover:text-purple-300 transition-colors cursor-pointer whitespace-nowrap shrink-0 self-start sm:self-center"
            >
              <History className="w-3.5 h-3.5" />
              <span className="tabular-nums">History ({recommendationHistory.length})</span>
            </button>
          )}
        </div>

        {/* Previous Recommendation History Drawer */}
        {showHistory && recommendationHistory.length > 0 && (
          <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                Previously Generated Recommendations
              </span>
              <button
                type="button"
                onClick={() => setShowHistory(false)}
                className="text-xs text-slate-500 hover:text-slate-800 dark:hover:text-white cursor-pointer"
              >
                Close
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {recommendationHistory.map((entry) => (
                <button
                  key={entry.id}
                  type="button"
                  onClick={() => {
                    setRecommendations(entry.projects);
                    setActiveBatchLabel(
                      `${entry.inputs.interestedDomain} · ${entry.inputs.difficultyLevel} · ${entry.inputs.teamMode}`
                    );
                    setShowHistory(false);
                  }}
                  className="text-left p-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:border-purple-400 transition-colors cursor-pointer"
                >
                  <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                    {entry.inputs.interestedDomain} ({entry.projects.length} projects)
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5 tabular-nums">
                    {entry.inputs.branch} · {entry.inputs.difficultyLevel} · {new Date(entry.createdAt).toLocaleDateString()}
                  </p>
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Engineering Branch
            </label>
            <select
              value={branch}
              onChange={(e) => setBranch(e.target.value)}
              className="w-full px-3.5 py-2.5 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white focus:outline-none focus:border-blue-500"
            >
              {!BRANCH_OPTIONS.includes(branch) && <option value={branch}>{branch}</option>}
              {BRANCH_OPTIONS.map((b) => (
                <option key={b} value={b}>{b}</option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Semester
            </label>
            <select
              value={semester}
              onChange={(e) => setSemester(e.target.value)}
              className="w-full px-3.5 py-2.5 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white focus:outline-none focus:border-blue-500"
            >
              {!SEMESTER_OPTIONS.includes(semester) && <option value={semester}>{semester}</option>}
              {SEMESTER_OPTIONS.map((sem) => (
                <option key={sem} value={sem}>{sem}</option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Programming Knowledge
            </label>
            <select
              value={programmingKnowledge}
              onChange={(e) => setProgrammingKnowledge(e.target.value)}
              className="w-full px-3.5 py-2.5 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white focus:outline-none focus:border-blue-500"
            >
              {PROGRAMMING_LEVELS.map((lvl) => (
                <option key={lvl} value={lvl}>{lvl}</option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Interested Domain
            </label>
            <select
              value={interestedDomain}
              onChange={(e) => setInterestedDomain(e.target.value)}
              className="w-full px-3.5 py-2.5 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white focus:outline-none focus:border-blue-500"
            >
              {DOMAIN_OPTIONS.map((dom) => (
                <option key={dom} value={dom}>{dom}</option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Difficulty Level
            </label>
            <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl">
              {(['Beginner', 'Intermediate', 'Advanced'] as ProjectDifficulty[]).map((lvl) => (
                <button
                  key={lvl}
                  type="button"
                  onClick={() => setDifficultyLevel(lvl)}
                  className={`py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                    difficultyLevel === lvl
                      ? 'bg-white dark:bg-slate-900 text-blue-700 dark:text-blue-400 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {lvl}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Project Format
            </label>
            <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl">
              {(['Individual', 'Team'] as ProjectTeamMode[]).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setTeamMode(mode)}
                  className={`py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                    teamMode === mode
                      ? 'bg-white dark:bg-slate-900 text-purple-700 dark:text-purple-300 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {mode}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Technical Skills Input */}
        <div className="space-y-2">
          <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
            Technical Skills (press Enter or click Add)
          </label>
          <div className="flex gap-2">
            <input
              type="text"
              value={skillInput}
              onChange={(e) => setSkillInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  addSkill();
                }
              }}
              placeholder="e.g., Python, React, TensorFlow, Arduino, SQL, Docker..."
              className="flex-1 px-3.5 py-2.5 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-blue-500"
            />
            <button
              type="button"
              onClick={addSkill}
              className="inline-flex items-center gap-1 px-4 py-2.5 rounded-xl text-xs font-semibold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-blue-50 hover:text-blue-700 dark:hover:bg-slate-700 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Skill</span>
            </button>
          </div>
          {skills.length > 0 && (
            <div className="flex flex-wrap gap-2 pt-1">
              {skills.map((skill) => (
                <button
                  key={skill}
                  type="button"
                  onClick={() => removeSkill(skill)}
                  title={`Remove ${skill}`}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800 hover:bg-rose-50 hover:text-rose-700 hover:border-rose-200 transition-colors cursor-pointer"
                >
                  <span>{skill}</span>
                  <X className="w-3 h-3" />
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Generates 5 tailored projects with abstract, architecture, steps, expected outcomes, and uniqueness.
          </p>
          <button
            type="submit"
            disabled={loading}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-semibold bg-gradient-to-r from-blue-600 to-purple-600 hover:from-blue-700 hover:to-purple-700 text-white disabled:opacity-60 transition-all cursor-pointer whitespace-nowrap shrink-0"
          >
            {loading ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Generating 5 Tailored Projects...</span>
              </>
            ) : (
              <>
                <Sparkles className="w-4 h-4" />
                <span>Recommend 5 Projects</span>
              </>
            )}
          </button>
        </div>
      </form>

      {/* Error Message */}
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

      {/* Results List */}
      {recommendations.length > 0 && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h3 className="text-base font-semibold text-slate-900 dark:text-white tabular-nums">
                {recommendations.length} Recommended Engineering Projects
              </h3>
              {activeBatchLabel && (
                <p className="text-xs text-slate-500 dark:text-slate-400">{activeBatchLabel}</p>
              )}
            </div>
            <button
              type="button"
              onClick={() => handleGenerate()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-purple-400 hover:text-purple-700 disabled:opacity-50 cursor-pointer self-start sm:self-center"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Generate 5 Fresh Alternatives</span>
            </button>
          </div>

          <div className="space-y-4">
            {recommendations.map((project, idx) => (
              <ProjectDetailCard
                key={project.id}
                project={project}
                index={idx}
                isSaved={savedTitles.has(project.title.toLowerCase())}
                onToggleSave={onToggleSaveProject}
                onOpenRoadmap={onOpenRoadmap}
                onAskGuide={onAskGuide}
                defaultExpanded={idx === 0}
              />
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
