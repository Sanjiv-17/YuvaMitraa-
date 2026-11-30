import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  Clock,
  Loader2,
  RefreshCw,
  Sparkles,
  UserCheck,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import {
  checkEligibility,
  EligibilityCourseInput,
  EligibilityOpportunityInput,
} from '../../services/api';
import { Course, EligibilityResult, UserProfile } from '../../types';

interface OnDemandEligibilityCheckerProps {
  opportunity: EligibilityOpportunityInput;
  onResultReady?: (result: EligibilityResult) => void;
  onNavigateAway?: () => void;
  compact?: boolean;
}

const CACHE_STORAGE_KEY = 'ym_eligibility_cache_v1';
const memoryCache = new Map<string, EligibilityResult>();

function makeCacheKey(userId: string, opportunityId: string): string {
  return `${userId || 'guest'}::${opportunityId}`;
}

function readCachedEligibility(userId: string, opportunityId: string): EligibilityResult | null {
  const key = makeCacheKey(userId, opportunityId);
  const inMem = memoryCache.get(key);
  if (inMem) return inMem;
  try {
    const raw = localStorage.getItem(CACHE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    const entry = parsed?.[key];
    if (entry && typeof entry.matchPercentage === 'number') {
      const normalized: EligibilityResult = {
        matchPercentage: Math.max(0, Math.min(100, Math.round(entry.matchPercentage))),
        matchingSkills: Array.isArray(entry.matchingSkills) ? entry.matchingSkills : [],
        skillGaps: Array.isArray(entry.skillGaps) ? entry.skillGaps : [],
        recommendedCourseIds: Array.isArray(entry.recommendedCourseIds)
          ? entry.recommendedCourseIds
          : [],
      };
      memoryCache.set(key, normalized);
      return normalized;
    }
  } catch {
    // Ignore storage parse errors
  }
  return null;
}

function writeCachedEligibility(
  userId: string,
  opportunityId: string,
  result: EligibilityResult
): void {
  const key = makeCacheKey(userId, opportunityId);
  memoryCache.set(key, result);
  try {
    const raw = localStorage.getItem(CACHE_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    const next = typeof parsed === 'object' && parsed !== null ? { ...parsed } : {};
    next[key] = result;
    // Keep cache compact (latest 60 entries)
    const keys = Object.keys(next);
    if (keys.length > 60) {
      for (const oldKey of keys.slice(0, keys.length - 60)) {
        delete next[oldKey];
      }
    }
    localStorage.setItem(CACHE_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage write errors
  }
}

function isProfileCompleteForEligibility(user: UserProfile | null | undefined): {
  complete: boolean;
  missingFields: string[];
} {
  if (!user) {
    return { complete: false, missingFields: ['skills', 'education', 'interests'] };
  }
  const hasSkills =
    (user.skills || []).filter((s) => s && s.trim()).length > 0 ||
    (user.nonTechnicalSkills || []).filter((s) => s && s.trim()).length > 0;
  const hasEducation = Boolean(
    (user.education || user.course || user.branch || '').trim()
  );
  const hasInterests = (user.interests || []).filter((i) => i && i.trim()).length > 0;

  const missingFields: string[] = [];
  if (!hasSkills) missingFields.push('skills');
  if (!hasEducation) missingFields.push('education');
  if (!hasInterests) missingFields.push('interests');

  return {
    complete: missingFields.length === 0,
    missingFields,
  };
}

function buildLearnCoursesPayload(courses: Course[]): EligibilityCourseInput[] {
  return (courses || []).map((c) => {
    const moduleTopics = (c.modules || []).flatMap((m) => [
      m.title,
      ...(m.keyTakeaways || []).slice(0, 2),
    ]);
    const skillsCovered = Array.from(
      new Set([c.category, ...moduleTopics].map((s) => String(s || '').trim()).filter(Boolean))
    ).slice(0, 12);
    return {
      id: c.id,
      title: c.title,
      skillsCovered,
    };
  });
}

function courseCoversSkillGap(course: Course, skillGap: string): boolean {
  const cleanGap = skillGap
    .toLowerCase()
    .replace(/[^a-z0-9+#.\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleanGap) return false;

  const corpus = [
    course.title,
    course.category,
    course.description,
    ...(course.modules || []).flatMap((m) => [m.title, ...(m.keyTakeaways || [])]),
  ]
    .join(' ')
    .toLowerCase();

  if (corpus.includes(cleanGap)) return true;

  const tokens = cleanGap
    .split(/[\s/,-]+/)
    .filter((t) => t.length >= 3 && !['and', 'the', 'for', 'with', 'basic', 'basics'].includes(t));
  if (tokens.length === 0) return false;
  return tokens.some((tok) => corpus.includes(tok));
}

export const OnDemandEligibilityChecker: React.FC<OnDemandEligibilityCheckerProps> = ({
  opportunity,
  onResultReady,
  onNavigateAway,
  compact = false,
}) => {
  const { user, courses, setSelectedCourseForPlayer, setActiveTab } = useApp();
  const userId = user?.id || 'guest';

  const [result, setResult] = useState<EligibilityResult | null>(() =>
    readCachedEligibility(userId, opportunity.id)
  );
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Sync cached result when switching opportunities (NO automatic AI call)
  useEffect(() => {
    const cached = readCachedEligibility(userId, opportunity.id);
    setResult(cached);
    setError(null);
    setIsLoading(false);
    if (cached) {
      onResultReady?.(cached);
    }
  }, [userId, opportunity.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const profileStatus = useMemo(() => isProfileCompleteForEligibility(user), [user]);
  const learnCoursesPayload = useMemo(() => buildLearnCoursesPayload(courses), [courses]);

  const handleCheckEligibility = async () => {
    if (!profileStatus.complete || isLoading) return;
    setIsLoading(true);
    setError(null);
    try {
      const fresh = await checkEligibility(opportunity, user, learnCoursesPayload);
      writeCachedEligibility(userId, opportunity.id, fresh);
      setResult(fresh);
      onResultReady?.(fresh);
    } catch (err: any) {
      setError(err?.message || 'Unable to analyze your profile right now. Please try again.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleOpenCourse = (course: Course) => {
    setSelectedCourseForPlayer(course);
    onNavigateAway?.();
    setActiveTab('course-player');
  };

  const handleOpenProfile = () => {
    onNavigateAway?.();
    setActiveTab('profile');
  };

  // Resolve ONLY real Learn courses returned by Gemini
  const recommendedCourses = useMemo(() => {
    if (!result?.recommendedCourseIds?.length) return [];
    const byId = new Map((courses || []).map((c) => [c.id, c]));
    return result.recommendedCourseIds
      .map((id) => byId.get(id))
      .filter((c): c is Course => Boolean(c));
  }, [result, courses]);

  // Identify skill gaps not covered by any recommended course
  const uncoveredSkillGaps = useMemo(() => {
    const gaps = result?.skillGaps || [];
    if (gaps.length === 0) return [];
    if (recommendedCourses.length === 0) return gaps;
    return gaps.filter(
      (gap) => !recommendedCourses.some((course) => courseCoversSkillGap(course, gap))
    );
  }, [result, recommendedCourses]);

  // Incomplete profile state
  if (!profileStatus.complete) {
    return (
      <div className="rounded-2xl border border-amber-200 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <AlertCircle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
          <div className="space-y-0.5">
            <p className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-white">
              Complete your profile to check eligibility
            </p>
            <p className="text-[11px] text-slate-600 dark:text-slate-400">
              Add your {profileStatus.missingFields.join(', ')} in My Profile to run a personalized check.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={handleOpenProfile}
          className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#FF7A00] hover:bg-[#E06900] text-white text-xs font-semibold transition-colors cursor-pointer shrink-0"
        >
          <UserCheck className="w-3.5 h-3.5" />
          <span>My Profile</span>
        </button>
      </div>
    );
  }

  // Initial / Loading state (before user taps Check Eligibility)
  if (!result) {
    return (
      <div className="space-y-2.5">
        <button
          type="button"
          onClick={handleCheckEligibility}
          disabled={isLoading}
          className={`w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[#FF7A00] hover:bg-[#E06900] disabled:opacity-70 text-white font-semibold transition-colors cursor-pointer ${
            compact ? 'px-4 py-2.5 text-xs' : 'px-5 py-3 text-xs sm:text-sm'
          }`}
        >
          {isLoading ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Analyzing your profile...</span>
            </>
          ) : (
            <>
              <Sparkles className="w-4 h-4" />
              <span>Check Eligibility</span>
            </>
          )}
        </button>

        {error && (
          <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs flex items-center justify-between gap-2">
            <span>{error}</span>
            <button
              type="button"
              onClick={handleCheckEligibility}
              className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-semibold shrink-0 cursor-pointer"
            >
              Retry
            </button>
          </div>
        )}
      </div>
    );
  }

  // Circular progress ring styling based on matchPercentage
  const pct = result.matchPercentage;
  const ringRadius = compact ? 26 : 32;
  const ringSize = compact ? 68 : 80;
  const strokeWidth = compact ? 6 : 7;
  const circumference = 2 * Math.PI * ringRadius;
  const strokeDashoffset = circumference - (pct / 100) * circumference;

  const progressTone =
    pct >= 70
      ? {
          stroke: '#10B981',
          textClass: 'text-emerald-600 dark:text-emerald-400',
          label: 'Strong Match',
        }
      : pct >= 40
      ? {
          stroke: '#FF7A00',
          textClass: 'text-[#FF7A00] dark:text-orange-400',
          label: 'Moderate Match',
        }
      : {
          stroke: '#EF4444',
          textClass: 'text-red-600 dark:text-red-400',
          label: 'Low Match',
        };

  return (
    <div className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-4">
      {/* Header Row: Circular Progress + Match Summary + Re-check */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3.5 min-w-0">
          <div
            className="relative flex items-center justify-center shrink-0"
            style={{ width: ringSize, height: ringSize }}
          >
            <svg
              width={ringSize}
              height={ringSize}
              viewBox={`0 0 ${ringSize} ${ringSize}`}
              className="-rotate-90"
              aria-label={`Eligibility match ${pct} percent`}
            >
              <circle
                cx={ringSize / 2}
                cy={ringSize / 2}
                r={ringRadius}
                fill="none"
                stroke="currentColor"
                strokeWidth={strokeWidth}
                className="text-slate-100 dark:text-slate-800"
              />
              <circle
                cx={ringSize / 2}
                cy={ringSize / 2}
                r={ringRadius}
                fill="none"
                stroke={progressTone.stroke}
                strokeWidth={strokeWidth}
                strokeLinecap="round"
                strokeDasharray={circumference}
                strokeDashoffset={strokeDashoffset}
                className="transition-all duration-500"
              />
            </svg>
            <span
              className={`absolute text-sm sm:text-base font-extrabold tabular-nums ${progressTone.textClass}`}
            >
              {pct}%
            </span>
          </div>

          <div className="min-w-0">
            <div className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white">
              Eligibility Match
            </div>
            <div className={`text-xs font-semibold ${progressTone.textClass}`}>
              {progressTone.label}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
              {result.matchingSkills.length} matching · {result.skillGaps.length} gaps
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={handleCheckEligibility}
          disabled={isLoading}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 transition-colors cursor-pointer disabled:opacity-60 shrink-0"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
          <span>{isLoading ? 'Analyzing your profile...' : 'Re-check'}</span>
        </button>
      </div>

      {error && (
        <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs">
          {error}
        </div>
      )}

      {/* Matching Skills (Green Chips) & Skill Gaps (Orange Chips) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-3 border-t border-slate-100 dark:border-slate-800">
        <div className="space-y-2">
          <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-700 dark:text-emerald-400">
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
            <span>Matching Skills</span>
          </div>
          {result.matchingSkills.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {result.matchingSkills.map((skill, idx) => (
                <span
                  key={`${skill}-${idx}`}
                  className="inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-semibold bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800"
                >
                  {skill}
                </span>
              ))}
            </div>
          ) : (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              No matching skills identified yet.
            </p>
          )}
        </div>

        <div className="space-y-2">
          <div className="flex items-center gap-1.5 text-xs font-bold text-[#E06900] dark:text-orange-400">
            <AlertCircle className="w-3.5 h-3.5 shrink-0" />
            <span>Skill Gaps</span>
          </div>
          {result.skillGaps.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {result.skillGaps.map((gap, idx) => (
                <span
                  key={`${gap}-${idx}`}
                  className="inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-semibold bg-orange-50 dark:bg-orange-950/50 text-orange-700 dark:text-orange-300 border border-orange-200 dark:border-orange-800"
                >
                  {gap}
                </span>
              ))}
            </div>
          ) : (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              No major skill gaps detected.
            </p>
          )}
        </div>
      </div>

      {/* Recommended Courses from Learn Section ONLY */}
      {(recommendedCourses.length > 0 || uncoveredSkillGaps.length > 0) && (
        <div className="space-y-3 pt-3 border-t border-slate-100 dark:border-slate-800">
          <div className="flex items-center gap-1.5 text-xs font-bold text-slate-900 dark:text-white">
            <BookOpen className="w-3.5 h-3.5 text-[#0284C7]" />
            <span>Recommended Courses to Close Gaps</span>
          </div>

          {recommendedCourses.length > 0 && (
            <div className="space-y-2">
              {recommendedCourses.map((course) => (
                <div
                  key={course.id}
                  className="rounded-xl bg-slate-50 dark:bg-slate-800/70 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-white leading-snug">
                      {course.title}
                    </div>
                    <div className="inline-flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                      <Clock className="w-3 h-3 shrink-0" />
                      <span>
                        {course.durationHours} {course.durationHours === 1 ? 'hour' : 'hours'}
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleOpenCourse(course)}
                    className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#0284C7] hover:bg-sky-700 text-white text-xs font-semibold transition-colors cursor-pointer shrink-0"
                  >
                    <BookOpen className="w-3.5 h-3.5" />
                    <span>Start Learning</span>
                  </button>
                </div>
              ))}
            </div>
          )}

          {uncoveredSkillGaps.length > 0 && (
            <div className="space-y-1">
              {uncoveredSkillGaps.map((skill, idx) => (
                <p
                  key={`${skill}-${idx}`}
                  className="text-xs text-slate-600 dark:text-slate-400"
                >
                  No course available yet for: <span className="font-semibold text-slate-800 dark:text-slate-200">{skill}</span>
                </p>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
