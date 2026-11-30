import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  Bot,
  ExternalLink,
  Globe,
  Loader2,
  Send,
  Sparkles,
  User as UserIcon,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import {
  askStudyAssistantDetailed,
  MentorLanguage,
  RecommendedCourseCard,
  VerifiedOpportunityCard,
} from '../../services/api';
import {
  CareerPathRecommendation,
  SelectedCareerPlan,
} from '../../types/careerGuidance';

interface ChatMessage {
  id: string;
  sender: 'user' | 'ai';
  text: string;
  suggestedQuestions?: string[];
  opportunities?: VerifiedOpportunityCard[];
  recommendedCourses?: RecommendedCourseCard[];
  timestamp: string;
}

interface CareerMentorInlineChatProps {
  selectedCareer: CareerPathRecommendation | null;
  careerPlan: SelectedCareerPlan | null;
  completedTasksCount: number;
  totalTasksCount: number;
  learnedSkills: string[];
  initialDraftPrompt?: string;
  onConsumeDraftPrompt?: () => void;
}

const LANGUAGES: MentorLanguage[] = ['English', 'Hindi', 'Kannada', 'Tamil', 'Telugu', 'Marathi'];

function isSafeHttpUrl(url?: string): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export const CareerMentorInlineChat: React.FC<CareerMentorInlineChatProps> = ({
  selectedCareer,
  careerPlan,
  completedTasksCount,
  totalTasksCount,
  learnedSkills,
  initialDraftPrompt,
  onConsumeDraftPrompt,
}) => {
  const {
    user,
    courses,
    language,
    setActiveTab,
    setSelectedCourseForPlayer,
  } = useApp();

  const defaultLang: MentorLanguage = LANGUAGES.includes(language as MentorLanguage)
    ? (language as MentorLanguage)
    : 'English';

  const [chatLanguage, setChatLanguage] = useState<MentorLanguage>(defaultLang);
  const [input, setInput] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>(() => [
    {
      id: 'welcome-guidance-mentor',
      sender: 'ai',
      text: selectedCareer
        ? `Hello ${(user?.name || 'Student').split(' ')[0]}! I have your YuvaMitraa profile and your selected "${selectedCareer.title}" career plan in context. Ask me about bridging missing skills, choosing your next project, preparing for interviews, or checking internship eligibility.`
        : `Hello ${(user?.name || 'Student').split(' ')[0]}! I am your YuvaMitraa AI Career Assistant. Ask me any question about career paths, skills to learn next, resume projects, or interview preparation based on your profile.`,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    },
  ]);

  const scrollEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isSending]);

  useEffect(() => {
    if (initialDraftPrompt && initialDraftPrompt.trim()) {
      setInput(initialDraftPrompt.trim());
      onConsumeDraftPrompt?.();
    }
  }, [initialDraftPrompt, onConsumeDraftPrompt]);

  const starterPrompts = useMemo(() => {
    const careerName = selectedCareer?.title || user?.preferredDomain || 'my target career';
    const topMissing =
      careerPlan?.missingSkillBreakdown?.[0]?.skill ||
      selectedCareer?.missingSkills?.[0]?.skill ||
      'the most important missing skill';

    return [
      `How should I start learning ${topMissing} for ${careerName} in the next 30 days?`,
      `Which project from my profile should I highlight for ${careerName} internships?`,
      `Give me a mock technical interview question for ${careerName} and evaluate my approach.`,
      `Am I ready to apply for internships in ${careerName}, or what should I strengthen first?`,
    ];
  }, [selectedCareer, careerPlan, user?.preferredDomain]);

  const availableCoursesPayload: RecommendedCourseCard[] = useMemo(
    () =>
      (courses || []).map((c) => ({
        id: c.id,
        title: c.title,
        category: c.category,
        level: c.level,
        durationHours: c.durationHours,
      })),
    [courses]
  );

  const sendMessage = async (textOverride?: string) => {
    const trimmed = (textOverride ?? input).trim();
    if (!trimmed || isSending) return;

    setErrorMsg(null);
    const userMessage: ChatMessage = {
      id: `user-${Date.now()}`,
      sender: 'user',
      text: trimmed,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    };

    const nextMessages = [...messages, userMessage];
    setMessages(nextMessages);
    if (!textOverride) setInput('');
    setIsSending(true);

    try {
      const historyPayload = nextMessages.slice(-8).map((m) => ({
        sender: m.sender,
        text: m.text,
      }));

      const missingList = (
        careerPlan?.missingSkillBreakdown ||
        selectedCareer?.missingSkills ||
        []
      )
        .map((m) => m.skill)
        .filter((sk) => !learnedSkills.includes(sk));

      const careerSummaryNote = [
        selectedCareer ? `Selected Career Path: ${selectedCareer.title} (${selectedCareer.domain})` : '',
        missingList.length > 0 ? `Remaining Missing Skills: ${missingList.join(', ')}` : '',
        learnedSkills.length > 0 ? `Recently Learned Skills: ${learnedSkills.join(', ')}` : '',
        totalTasksCount > 0 ? `Career Roadmap Progress: ${completedTasksCount}/${totalTasksCount} tasks completed` : '',
      ]
        .filter(Boolean)
        .join(' | ');

      const userContext = {
        name: user?.name,
        role: user?.role,
        education: user?.education,
        course: user?.course,
        branch: user?.branch,
        studyYear: user?.studyYear,
        graduationYear: user?.graduationYear,
        location: user?.preferredLocation || user?.location,
        skills: Array.from(new Set([...(user?.skills || []), ...learnedSkills])),
        nonTechnicalSkills: user?.nonTechnicalSkills,
        interests: user?.interests,
        preferredRoles: user?.preferredRoles,
        preferredDomain: selectedCareer?.title || user?.preferredDomain,
        careerGoals: careerSummaryNote
          ? `${user?.careerGoals ? `${user.careerGoals}. ` : ''}${careerSummaryNote}`
          : user?.careerGoals,
        projects: user?.projects,
        resumeExcerpt: (user?.resumeText || '').slice(0, 1400),
      };

      const response = await askStudyAssistantDetailed(
        trimmed,
        historyPayload,
        chatLanguage,
        userContext,
        'career-path',
        {
          difficulty: 'Intermediate',
          availableCourses: availableCoursesPayload,
        }
      );

      const aiMessage: ChatMessage = {
        id: `ai-${Date.now()}`,
        sender: 'ai',
        text: response.reply || 'I could not generate a response right now. Please try rephrasing your question.',
        suggestedQuestions: response.suggestedQuestions,
        opportunities: response.opportunities,
        recommendedCourses: response.recommendedCourses,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      };

      setMessages((prev) => [...prev, aiMessage]);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Unable to reach the AI Career Assistant right now.');
    } finally {
      setIsSending(false);
    }
  };

  const handleOpenCourse = (courseId: string) => {
    const found = courses.find((c) => c.id === courseId);
    if (found) {
      setSelectedCourseForPlayer(found);
      setActiveTab('course-player');
    } else {
      setActiveTab('learn');
    }
  };

  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden flex flex-col">
      {/* Chat Header */}
      <div className="p-4 sm:p-5 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start sm:items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-orange-50 dark:bg-orange-950/60 border border-orange-200 dark:border-orange-900 flex items-center justify-center shrink-0">
            <Bot className="w-5 h-5 text-[#FF7A00]" />
          </div>
          <div>
            <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
              AI Career Guidance Mentor
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {selectedCareer
                ? `Context synced with your profile & "${selectedCareer.title}" roadmap`
                : 'Context synced with your YuvaMitraa education, skills, projects & goals'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-2.5 py-1.5">
            <Globe className="w-3.5 h-3.5 text-slate-400" />
            <select
              value={chatLanguage}
              onChange={(e) => setChatLanguage(e.target.value as MentorLanguage)}
              className="bg-transparent text-xs font-semibold text-slate-700 dark:text-slate-200 focus:outline-none cursor-pointer"
              aria-label="Mentor response language"
            >
              {LANGUAGES.map((lang) => (
                <option key={lang} value={lang} className="text-slate-900">
                  {lang}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            onClick={() => setActiveTab('ai-assistant')}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 transition-colors cursor-pointer"
          >
            <span>Full AI Workspace</span>
            <ArrowUpRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Starter Prompt Bar */}
      <div className="px-4 sm:px-5 py-3 bg-slate-50/80 dark:bg-slate-950/40 border-b border-slate-200 dark:border-slate-800 flex flex-wrap gap-2">
        {starterPrompts.map((prompt, idx) => (
          <button
            key={idx}
            type="button"
            disabled={isSending}
            onClick={() => sendMessage(prompt)}
            className="text-left text-xs px-3 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:border-[#FF7A00] text-slate-700 dark:text-slate-200 transition-colors cursor-pointer disabled:opacity-50"
          >
            {prompt}
          </button>
        ))}
      </div>

      {/* Messages Area */}
      <div className="p-4 sm:p-5 space-y-4 max-h-[460px] overflow-y-auto bg-[#F8FAFC]/50 dark:bg-slate-950/20">
        {messages.map((msg) => {
          const isUser = msg.sender === 'user';
          return (
            <div key={msg.id} className={`flex gap-3 ${isUser ? 'justify-end' : 'justify-start'}`}>
              {!isUser && (
                <div className="w-8 h-8 rounded-lg bg-orange-50 dark:bg-orange-950/60 border border-orange-200 dark:border-orange-900 flex items-center justify-center shrink-0 mt-0.5">
                  <Sparkles className="w-4 h-4 text-[#FF7A00]" />
                </div>
              )}

              <div className={`max-w-[85%] space-y-2 ${isUser ? 'items-end flex flex-col' : ''}`}>
                <div
                  className={`rounded-2xl px-4 py-3 text-xs sm:text-sm leading-relaxed whitespace-pre-wrap ${
                    isUser
                      ? 'bg-[#FF7A00] text-white'
                      : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-100'
                  }`}
                >
                  {msg.text}
                </div>

                {/* Inline recommended YuvaMitraa courses if returned */}
                {!isUser && msg.recommendedCourses && msg.recommendedCourses.length > 0 && (
                  <div className="flex flex-wrap gap-2 pt-1">
                    {msg.recommendedCourses.slice(0, 3).map((course) => (
                      <button
                        key={course.id}
                        type="button"
                        onClick={() => handleOpenCourse(course.id)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-50 dark:bg-sky-950/50 border border-sky-200 dark:border-sky-900 text-[#0284C7] dark:text-sky-300 text-xs font-semibold hover:bg-sky-100 dark:hover:bg-sky-950 transition-colors cursor-pointer"
                      >
                        <span>Open Course: {course.title}</span>
                        <ArrowUpRight className="w-3.5 h-3.5" />
                      </button>
                    ))}
                  </div>
                )}

                {/* Inline verified opportunities if returned */}
                {!isUser && msg.opportunities && msg.opportunities.length > 0 && (
                  <div className="w-full space-y-1.5 pt-1">
                    {msg.opportunities.slice(0, 2).map((opp) => (
                      <div
                        key={opp.id}
                        className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800/70 text-xs"
                      >
                        <div className="min-w-0">
                          <span className="font-semibold text-slate-900 dark:text-white">
                            {opp.title}
                          </span>
                          <span className="text-slate-500 dark:text-slate-400">
                            {' '}· {opp.company} · {opp.location}
                          </span>
                        </div>
                        {isSafeHttpUrl(opp.applyUrl) && (
                          <a
                            href={opp.applyUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-[#0284C7] dark:text-sky-400 font-semibold shrink-0 hover:underline"
                          >
                            <span>View</span>
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                {/* Suggested Follow-up Questions */}
                {!isUser && msg.suggestedQuestions && msg.suggestedQuestions.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {msg.suggestedQuestions.slice(0, 3).map((q, qIdx) => (
                      <button
                        key={qIdx}
                        type="button"
                        disabled={isSending}
                        onClick={() => sendMessage(q)}
                        className="text-left text-[11px] font-medium px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-orange-50 dark:hover:bg-orange-950/50 text-slate-700 dark:text-slate-300 hover:text-[#FF7A00] transition-colors cursor-pointer"
                      >
                        {q}
                      </button>
                    ))}
                  </div>
                )}

                <span className="text-[10px] text-slate-400 tabular-nums">{msg.timestamp}</span>
              </div>

              {isUser && (
                <div className="w-8 h-8 rounded-lg bg-slate-200 dark:bg-slate-800 flex items-center justify-center shrink-0 mt-0.5">
                  <UserIcon className="w-4 h-4 text-slate-600 dark:text-slate-300" />
                </div>
              )}
            </div>
          );
        })}

        {isSending && (
          <div className="flex items-center gap-2.5 text-xs text-slate-500 dark:text-slate-400">
            <Loader2 className="w-4 h-4 animate-spin text-[#FF7A00]" />
            <span>Your AI Career Mentor is reviewing your profile and drafting a response...</span>
          </div>
        )}
        <div ref={scrollEndRef} />
      </div>

      {errorMsg && (
        <div className="px-4 py-2.5 bg-rose-50 dark:bg-rose-950/40 border-t border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300">
          {errorMsg}
        </div>
      )}

      {/* Composer */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          sendMessage();
        }}
        className="p-3 sm:p-4 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center gap-2"
      >
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ask about skills, projects, roadmaps, internships, or practice an interview answer..."
          className="flex-1 px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs sm:text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-[#FF7A00]"
          disabled={isSending}
        />
        <button
          type="submit"
          disabled={isSending || !input.trim()}
          className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#FF7A00] hover:bg-[#E06900] disabled:opacity-50 text-white text-xs sm:text-sm font-semibold transition-colors cursor-pointer shrink-0"
        >
          {isSending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
          <span className="hidden sm:inline">Ask Mentor</span>
        </button>
      </form>
    </div>
  );
};
