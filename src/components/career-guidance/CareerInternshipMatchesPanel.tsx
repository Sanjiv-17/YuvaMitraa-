import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  Briefcase,
  Building2,
  CheckCircle2,
  ExternalLink,
  HelpCircle,
  MapPin,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { evaluateInternshipsForCareer } from '../../services/careerGuidanceApi';
import {
  CareerPathRecommendation,
  EvaluatedInternshipMatch,
  InternshipEligibilityStatus,
} from '../../types/careerGuidance';

interface CareerInternshipMatchesPanelProps {
  selectedCareer: CareerPathRecommendation | null;
}

const VERIFIED_OFFICIAL_INTERNSHIP_PORTALS = [
  {
    name: 'AICTE National Internship Portal',
    url: 'https://internship.aicte-india.org/',
    description: 'Government-backed technical, engineering, and management internships across India.',
  },
  {
    name: 'National Career Service (NCS)',
    url: 'https://www.ncs.gov.in/',
    description: 'Ministry of Labour & Employment portal for verified apprenticeships and entry-level roles.',
  },
  {
    name: 'PM Internship Scheme Portal',
    url: 'https://pminternship.mca.gov.in/',
    description: 'Official Ministry of Corporate Affairs internship program with top Indian enterprises.',
  },
];

function isSafeHttpUrl(url?: string): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

const FILTER_OPTIONS: Array<{ id: 'all' | InternshipEligibilityStatus; label: string }> = [
  { id: 'all', label: 'All Verified' },
  { id: 'Eligible — Strong Match', label: 'Strong Match' },
  { id: 'Eligible — Build Missing Skills', label: 'Build Missing Skills' },
  { id: 'Check Requirements', label: 'Check Requirements' },
  { id: 'Requirements Not Confirmed', label: 'Not Confirmed' },
];

export const CareerInternshipMatchesPanel: React.FC<CareerInternshipMatchesPanelProps> = ({
  selectedCareer,
}) => {
  const {
    user,
    jobs,
    isLoadingOpportunities,
    refreshOpportunities,
    setSelectedJobForDetail,
    setActiveTab,
  } = useApp();

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | InternshipEligibilityStatus>('all');
  const [isRefreshing, setIsRefreshing] = useState(false);

  const matches: EvaluatedInternshipMatch[] = useMemo(
    () => evaluateInternshipsForCareer(user, jobs, selectedCareer),
    [user, jobs, selectedCareer]
  );

  const filteredMatches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return matches.filter((m) => {
      if (statusFilter !== 'all' && m.eligibilityStatus !== statusFilter) return false;
      if (!q) return true;
      const haystack = `${m.job.title} ${m.job.company} ${m.job.location} ${m.job.category} ${(m.job.requiredSkills || []).join(' ')}`.toLowerCase();
      return haystack.includes(q);
    });
  }, [matches, searchQuery, statusFilter]);

  const handleRefresh = async () => {
    setIsRefreshing(true);
    try {
      await refreshOpportunities();
    } finally {
      setIsRefreshing(false);
    }
  };

  const renderStatusIndicator = (status: InternshipEligibilityStatus) => {
    if (status === 'Eligible — Strong Match') {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{status}</span>
        </span>
      );
    }
    if (status === 'Eligible — Build Missing Skills') {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0284C7] dark:text-sky-400">
          <Sparkles className="w-4 h-4 shrink-0" />
          <span>{status}</span>
        </span>
      );
    }
    if (status === 'Check Requirements') {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-700 dark:text-amber-400">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{status}</span>
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300">
        <HelpCircle className="w-4 h-4 shrink-0" />
        <span>{status}</span>
      </span>
    );
  };

  return (
    <div className="space-y-6">
      {/* Header & Honest Eligibility Policy */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white">
              Verified Internship &amp; Role Matches
              {selectedCareer ? ` for ${selectedCareer.title}` : ''}
            </h2>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 leading-relaxed max-w-2xl">
              Only real, verified opportunities from YuvaMitraa&apos;s live feed are evaluated. Every eligibility status checks your recorded education, skills, and interests against the posting&apos;s stated requirements—we never guess or guarantee eligibility without verifying criteria.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleRefresh}
              disabled={isRefreshing || isLoadingOpportunities}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing || isLoadingOpportunities ? 'animate-spin' : ''}`} />
              <span>Refresh Live Feed</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('opportunities')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#FF7A00] hover:bg-[#E06900] text-white text-xs font-semibold transition-colors cursor-pointer"
            >
              <Briefcase className="w-3.5 h-3.5" />
              <span>All Opportunities</span>
            </button>
          </div>
        </div>

        {/* Search & Filter Row */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter by role, organization, skill, or city..."
              className="w-full pl-9 pr-3 py-2 text-xs sm:text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-[#0284C7]"
            />
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {FILTER_OPTIONS.map((opt) => {
              const active = statusFilter === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setStatusFilter(opt.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                    active
                      ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Results List */}
      {isLoadingOpportunities && matches.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-8 text-center text-sm text-slate-500 dark:text-slate-400">
          Evaluating live verified internships against your profile...
        </div>
      ) : filteredMatches.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 sm:p-8 space-y-4">
          <div className="space-y-1">
            <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
              {matches.length === 0
                ? 'No verified live internships are loaded yet'
                : 'No verified opportunities match this filter'}
            </h3>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 max-w-xl">
              {matches.length === 0
                ? 'YuvaMitraa never displays invented companies or sample internships. Refresh the live feed or browse verified national portals below.'
                : 'Try clearing your search text or selecting "All Verified" to inspect every available listing.'}
            </p>
          </div>
          {statusFilter !== 'all' || searchQuery ? (
            <button
              type="button"
              onClick={() => {
                setStatusFilter('all');
                setSearchQuery('');
              }}
              className="px-4 py-2 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-semibold cursor-pointer"
            >
              Reset Filters
            </button>
          ) : null}
        </div>
      ) : (
        <div className="space-y-4">
          {filteredMatches.map((match) => {
            const { job } = match;
            const totalSkills = match.matchedSkills.length + match.missingSkills.length;
            const skillMatchPercent =
              totalSkills > 0 ? Math.round((match.matchedSkills.length / totalSkills) * 100) : null;

            return (
              <article
                key={job.id}
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-4 transition-colors hover:border-slate-300 dark:hover:border-slate-700"
              >
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                      <span className="inline-flex items-center gap-1 font-semibold text-slate-700 dark:text-slate-200">
                        <Building2 className="w-3.5 h-3.5 text-slate-400" />
                        {job.company}
                      </span>
                      <span>·</span>
                      <span className="inline-flex items-center gap-1">
                        <MapPin className="w-3.5 h-3.5 text-slate-400" />
                        {job.location}
                      </span>
                      <span>·</span>
                      <span className="capitalize">{job.type}</span>
                      {job.duration ? (
                        <>
                          <span>·</span>
                          <span>{job.duration}</span>
                        </>
                      ) : null}
                      {job.stipend ? (
                        <>
                          <span>·</span>
                          <span className="font-medium text-slate-700 dark:text-slate-300 tabular-nums">
                            {job.stipend}
                          </span>
                        </>
                      ) : null}
                    </div>

                    <h3 className="text-base font-bold text-slate-900 dark:text-white leading-snug">
                      {job.title}
                    </h3>

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-0.5">
                      {renderStatusIndicator(match.eligibilityStatus)}
                      {skillMatchPercent !== null && (
                        <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                          · {match.matchedSkills.length}/{totalSkills} listed skills matched ({skillMatchPercent}%)
                        </span>
                      )}
                      <span className="inline-flex items-center gap-1 text-xs text-slate-500 dark:text-slate-400">
                        · <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                        Source: {job.opportunitySource || 'Verified Listing'}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setSelectedJobForDetail(job)}
                      className="px-4 py-2 rounded-xl bg-[#FF7A00] hover:bg-[#E06900] text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
                    >
                      View Details &amp; Apply
                    </button>
                    {isSafeHttpUrl(job.externalSourceUrl || job.originalUrl) && (
                      <a
                        href={job.externalSourceUrl || job.originalUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold transition-colors"
                      >
                        <span>Official Page</span>
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    )}
                  </div>
                </div>

                {/* Factual Recommendation & Eligibility Explanations */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-3 border-t border-slate-100 dark:border-slate-800 text-xs leading-relaxed">
                  <div className="space-y-1">
                    <div className="font-semibold text-slate-800 dark:text-slate-200">
                      Why this opportunity was recommended
                    </div>
                    <p className="text-slate-600 dark:text-slate-400">{match.matchReason}</p>
                  </div>
                  <div className="space-y-1">
                    <div className="font-semibold text-slate-800 dark:text-slate-200">
                      Eligibility &amp; requirement check
                    </div>
                    <p className="text-slate-600 dark:text-slate-400">{match.eligibilityExplanation}</p>
                  </div>
                </div>

                {/* Matched vs Missing Skills Summary */}
                {(match.matchedSkills.length > 0 || match.missingSkills.length > 0) && (
                  <div className="flex flex-wrap items-center gap-x-6 gap-y-2 pt-3 border-t border-slate-100 dark:border-slate-800 text-xs">
                    {match.matchedSkills.length > 0 && (
                      <div>
                        <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                          Matched skills:{' '}
                        </span>
                        <span className="text-slate-700 dark:text-slate-300">
                          {match.matchedSkills.join(' · ')}
                        </span>
                      </div>
                    )}
                    {match.missingSkills.length > 0 && (
                      <div>
                        <span className="font-semibold text-amber-700 dark:text-amber-400">
                          Skills to build:{' '}
                        </span>
                        <span className="text-slate-700 dark:text-slate-300">
                          {match.missingSkills.join(' · ')}
                        </span>
                      </div>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}

      {/* Verified National Portals */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-4">
        <div>
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">
            Verified National Internship Portals
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Explore additional government-verified opportunities directly on official Indian portals.
          </p>
        </div>
        <div className="divide-y divide-slate-100 dark:divide-slate-800">
          {VERIFIED_OFFICIAL_INTERNSHIP_PORTALS.map((portal) => (
            <div
              key={portal.url}
              className="py-3 first:pt-0 last:pb-0 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
            >
              <div>
                <div className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-white">
                  {portal.name}
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400">{portal.description}</p>
              </div>
              <a
                href={portal.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0284C7] dark:text-sky-400 hover:underline shrink-0"
              >
                <span>Open Portal</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
