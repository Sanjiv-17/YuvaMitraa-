import React, { useState, useEffect, useCallback } from 'react';
import {
  Search,
  RefreshCw,
  ExternalLink,
  Bookmark,
  BookmarkCheck,
  Calendar,
  MapPin,
  Trophy,
  Users,
  Globe,
  AlertCircle,
  Sparkles,
} from 'lucide-react';
import {
  HackathonCategory,
  HackathonEvent,
  HackathonScope,
} from '../../types/studentMode';
import { fetchLiveHackathons } from '../../services/studentModeApi';

const CATEGORIES: HackathonCategory[] = [
  'All',
  'AI/ML',
  'Cybersecurity',
  'Web Development',
  'IoT',
  'Robotics',
  'Data Science',
];

const SCOPES: HackathonScope[] = ['All', 'College', 'National', 'International'];

const OFFICIAL_PORTALS = [
  { name: 'Devpost Global Hackathons', url: 'https://devpost.com/hackathons' },
  { name: 'Unstop India Hackathons', url: 'https://unstop.com/hackathons' },
  { name: 'Devfolio Community Hackathons', url: 'https://devfolio.co/hackathons' },
  { name: 'Major League Hacking (MLH)', url: 'https://mlh.io/seasons/2026/events' },
  { name: 'Smart India Hackathon (SIH)', url: 'https://www.sih.gov.in/' },
];

function isSafeHttpsUrl(url?: string): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

interface HackathonFinderProps {
  savedHackathons: HackathonEvent[];
  onToggleSaveHackathon: (hackathon: HackathonEvent) => void;
}

export const HackathonFinder: React.FC<HackathonFinderProps> = ({
  savedHackathons,
  onToggleSaveHackathon,
}) => {
  const [category, setCategory] = useState<HackathonCategory>('All');
  const [scope, setScope] = useState<HackathonScope>('All');
  const [searchInput, setSearchInput] = useState('');
  const [hackathons, setHackathons] = useState<HackathonEvent[]>([]);
  const [sourcesUsed, setSourcesUsed] = useState<string[]>([]);
  const [groundingSources, setGroundingSources] = useState<{ title: string; uri: string }[]>([]);
  const [notice, setNotice] = useState<string | undefined>(undefined);
  const [fetchedAt, setFetchedAt] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(true);
  const [webSearching, setWebSearching] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const savedIds = new Set(savedHackathons.map((h) => h.id));

  const loadHackathons = useCallback(
    async (opts?: {
      cat?: HackathonCategory;
      sc?: HackathonScope;
      q?: string;
      forceRefresh?: boolean;
      useLiveWebSearch?: boolean;
    }) => {
      const targetCat = opts?.cat ?? category;
      const targetScope = opts?.sc ?? scope;
      const targetQuery = opts?.q ?? searchInput;
      const isWebSearch = Boolean(opts?.useLiveWebSearch);

      setError(null);
      if (isWebSearch) {
        setWebSearching(true);
      } else {
        setLoading(true);
      }

      try {
        const data = await fetchLiveHackathons({
          category: targetCat,
          scope: targetScope,
          searchQuery: targetQuery,
          forceRefresh: opts?.forceRefresh,
          useLiveWebSearch: isWebSearch,
        });
        setHackathons(data.hackathons || []);
        setSourcesUsed(data.sourcesUsed || []);
        setGroundingSources(data.groundingSources || []);
        setFetchedAt(data.fetchedAt || '');
        setNotice(data.notice);
      } catch (err: any) {
        setError(err?.message || 'Unable to fetch live hackathons right now.');
      } finally {
        setLoading(false);
        setWebSearching(false);
      }
    },
    [category, scope, searchInput]
  );

  useEffect(() => {
    loadHackathons();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleCategoryChange = (nextCat: HackathonCategory) => {
    setCategory(nextCat);
    loadHackathons({ cat: nextCat });
  };

  const handleScopeChange = (nextScope: HackathonScope) => {
    setScope(nextScope);
    loadHackathons({ sc: nextScope });
  };

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    loadHackathons({ q: searchInput });
  };

  return (
    <div className="space-y-6">
      {/* Header & Controls */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-5">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-xl font-semibold text-slate-900 dark:text-white">
              Live Hackathon Discovery
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-400">
              Verified college, national, and international hackathons fetched from live public directories and Google Search grounding.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => loadHackathons({ forceRefresh: true })}
              disabled={loading || webSearching}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-blue-400 hover:text-blue-700 dark:hover:text-blue-300 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Refresh Feeds</span>
            </button>

            <button
              type="button"
              onClick={() => loadHackathons({ useLiveWebSearch: true })}
              disabled={loading || webSearching}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium bg-purple-600 hover:bg-purple-700 text-white disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Sparkles className={`w-3.5 h-3.5 ${webSearching ? 'animate-spin' : ''}`} />
              <span>{webSearching ? 'Searching Web...' : 'Live Web Search'}</span>
            </button>
          </div>
        </div>

        {/* Search Input */}
        <form onSubmit={handleSearchSubmit} className="flex flex-col sm:flex-row gap-2.5">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search by hackathon name, organizer, city, or theme (e.g., AI, India, IEEE)..."
              className="w-full pl-10 pr-4 py-2.5 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-blue-500"
            />
          </div>
          <button
            type="submit"
            disabled={loading || webSearching}
            className="px-5 py-2.5 rounded-xl text-sm font-medium bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            Search Hackathons
          </button>
        </form>

        {/* Category & Scope Filters */}
        <div className="space-y-3 pt-1">
          <div className="flex items-center gap-2 overflow-x-auto pb-1">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400 shrink-0">Category:</span>
            <div className="flex items-center gap-1.5">
              {CATEGORIES.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => handleCategoryChange(cat)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    category === cat
                      ? 'bg-blue-600 text-white'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-blue-50 dark:hover:bg-slate-700'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 overflow-x-auto">
              <span className="text-xs font-medium text-slate-500 dark:text-slate-400 shrink-0">Level:</span>
              <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
                {SCOPES.map((sc) => (
                  <button
                    key={sc}
                    type="button"
                    onClick={() => handleScopeChange(sc)}
                    className={`px-3 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                      scope === sc
                        ? 'bg-white dark:bg-slate-900 text-purple-700 dark:text-purple-300 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {sc}
                  </button>
                ))}
              </div>
            </div>

            {sourcesUsed.length > 0 && (
              <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                Sources: {sourcesUsed.join(' · ')}
                {fetchedAt ? ` · Synced ${new Date(fetchedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : ''}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Error State */}
      {error && (
        <div className="bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-sm text-rose-800 dark:text-rose-200">
            <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={() => loadHackathons({ forceRefresh: true })}
            className="px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-rose-600 hover:bg-rose-700 text-white cursor-pointer whitespace-nowrap shrink-0 self-start sm:self-center"
          >
            Retry
          </button>
        </div>
      )}

      {/* Loading Skeletons */}
      {(loading || webSearching) && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {[0, 1, 2, 3].map((n) => (
            <div
              key={n}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3 animate-pulse"
            >
              <div className="h-3.5 w-40 bg-slate-200 dark:bg-slate-800 rounded" />
              <div className="h-5 w-3/4 bg-slate-200 dark:bg-slate-800 rounded" />
              <div className="h-3.5 w-1/2 bg-slate-100 dark:bg-slate-800 rounded" />
              <div className="grid grid-cols-2 gap-2 pt-2">
                <div className="h-3.5 bg-slate-100 dark:bg-slate-800 rounded" />
                <div className="h-3.5 bg-slate-100 dark:bg-slate-800 rounded" />
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Results Grid */}
      {!loading && !webSearching && hackathons.length > 0 && (
        <div className="space-y-4">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span className="tabular-nums font-medium">
              Showing {hackathons.length} verified upcoming &amp; open hackathon{hackathons.length === 1 ? '' : 's'}
            </span>
            <span>Every registration link points directly to the verified event source</span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {hackathons.map((hack) => {
              const isSaved = savedIds.has(hack.id);
              const safeUrl = isSafeHttpsUrl(hack.registrationUrl) ? hack.registrationUrl : '';
              return (
                <article
                  key={hack.id}
                  className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 flex flex-col justify-between gap-4 hover:border-blue-300 dark:hover:border-blue-700 transition-colors"
                >
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400">
                          <span className="font-semibold text-blue-700 dark:text-blue-400">{hack.category}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-medium text-purple-700 dark:text-purple-400">{hack.scope}</span>
                          <span aria-hidden="true">·</span>
                          <span>{hack.source}</span>
                        </div>
                        <h3 className="text-base font-semibold text-slate-900 dark:text-white leading-snug">
                          {hack.name}
                        </h3>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          Organized by <span className="font-medium text-slate-700 dark:text-slate-300">{hack.organizer}</span>
                        </p>
                      </div>

                      <button
                        type="button"
                        onClick={() => onToggleSaveHackathon(hack)}
                        aria-label={isSaved ? 'Remove saved hackathon' : 'Save hackathon'}
                        className={`p-2 rounded-lg border transition-colors cursor-pointer shrink-0 ${
                          isSaved
                            ? 'bg-purple-50 dark:bg-purple-950/50 border-purple-200 dark:border-purple-800 text-purple-700 dark:text-purple-300'
                            : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-500 hover:text-purple-700 hover:border-purple-300'
                        }`}
                      >
                        {isSaved ? <BookmarkCheck className="w-4 h-4" /> : <Bookmark className="w-4 h-4" />}
                      </button>
                    </div>

                    <dl className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs text-slate-600 dark:text-slate-300 pt-2 border-t border-slate-100 dark:border-slate-800">
                      <div className="flex items-start gap-2">
                        <Calendar className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 mt-0.5 shrink-0" />
                        <div>
                          <dt className="text-slate-400 dark:text-slate-500">Dates</dt>
                          <dd className="font-medium text-slate-800 dark:text-slate-200 tabular-nums">{hack.date}</dd>
                        </div>
                      </div>

                      <div className="flex items-start gap-2">
                        <MapPin className="w-3.5 h-3.5 text-purple-600 dark:text-purple-400 mt-0.5 shrink-0" />
                        <div>
                          <dt className="text-slate-400 dark:text-slate-500">Venue / Mode</dt>
                          <dd className="font-medium text-slate-800 dark:text-slate-200">{hack.venue}</dd>
                        </div>
                      </div>

                      <div className="flex items-start gap-2">
                        <Trophy className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 mt-0.5 shrink-0" />
                        <div>
                          <dt className="text-slate-400 dark:text-slate-500">Prize Pool</dt>
                          <dd className="font-medium text-slate-800 dark:text-slate-200 tabular-nums">{hack.prizeMoney}</dd>
                        </div>
                      </div>

                      <div className="flex items-start gap-2">
                        <Users className="w-3.5 h-3.5 text-purple-600 dark:text-purple-400 mt-0.5 shrink-0" />
                        <div>
                          <dt className="text-slate-400 dark:text-slate-500">Eligibility</dt>
                          <dd className="font-medium text-slate-800 dark:text-slate-200 line-clamp-2">{hack.eligibility}</dd>
                        </div>
                      </div>
                    </dl>
                  </div>

                  <div className="flex items-center justify-between gap-3 pt-3 border-t border-slate-100 dark:border-slate-800">
                    <span className="text-xs text-slate-500 dark:text-slate-400 truncate">
                      {hack.themes && hack.themes.length > 0 ? hack.themes.slice(0, 3).join(' · ') : hack.category}
                    </span>

                    {safeUrl && (
                      <a
                        href={safeUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white transition-colors whitespace-nowrap shrink-0"
                      >
                        <span>Register</span>
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        </div>
      )}

      {/* Honest Empty State (Never Fabricates Events) */}
      {!loading && !webSearching && hackathons.length === 0 && !error && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-8 text-center space-y-4">
          <div className="w-11 h-11 rounded-xl bg-blue-50 dark:bg-blue-950/50 text-blue-600 dark:text-blue-400 flex items-center justify-center mx-auto">
            <Globe className="w-5 h-5" />
          </div>
          <div className="space-y-1 max-w-lg mx-auto">
            <h3 className="text-base font-semibold text-slate-900 dark:text-white">
              No live hackathons matched this filter
            </h3>
            <p className="text-sm text-slate-600 dark:text-slate-400">
              {notice || 'We only show verified upcoming hackathons from live sources and never invent placeholder events.'}
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={() => {
                setCategory('All');
                setScope('All');
                setSearchInput('');
                loadHackathons({ cat: 'All', sc: 'All', q: '' });
              }}
              className="px-4 py-2 rounded-lg text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 cursor-pointer"
            >
              Reset Filters
            </button>
            <button
              type="button"
              onClick={() => loadHackathons({ useLiveWebSearch: true })}
              className="px-4 py-2 rounded-lg text-xs font-medium bg-purple-600 hover:bg-purple-700 text-white cursor-pointer"
            >
              Run Live Google Web Search
            </button>
          </div>
        </div>
      )}

      {/* Grounding Sources & Official Portals */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3">
        <h3 className="text-xs font-semibold text-slate-800 dark:text-slate-200">
          Verified Official Hackathon Directories
        </h3>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
          {OFFICIAL_PORTALS.map((portal) => (
            <a
              key={portal.url}
              href={portal.url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-blue-700 dark:text-blue-400 hover:text-purple-700 dark:hover:text-purple-300 font-medium"
            >
              <span>{portal.name}</span>
              <ExternalLink className="w-3 h-3" />
            </a>
          ))}
        </div>

        {groundingSources.length > 0 && (
          <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-1.5">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Google Search Grounding References:
            </p>
            <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs">
              {groundingSources.map((src, i) => (
                <a
                  key={`${src.uri}-${i}`}
                  href={src.uri}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-purple-700 dark:text-purple-400 hover:underline truncate max-w-xs"
                >
                  {src.title}
                </a>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
