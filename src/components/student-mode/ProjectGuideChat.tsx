import React, { useState, useRef, useEffect } from 'react';
import {
  Send,
  Loader2,
  Trash2,
  Copy,
  Check,
  AlertCircle,
  Bot,
  User,
  FolderKanban,
} from 'lucide-react';
import {
  ProjectGuideMessage,
  ProjectGuideTopic,
  SavedStudentProject,
  StudentProjectIdea,
} from '../../types/studentMode';
import { askProjectGuide } from '../../services/studentModeApi';

const GUIDE_TOPICS: { id: ProjectGuideTopic; starterPrompt: string }[] = [
  { id: 'Project Selection', starterPrompt: 'Help me compare and finalize the best project idea for my upcoming college hackathon.' },
  { id: 'Architecture & Diagrams', starterPrompt: 'Draw a clean system architecture diagram and explain how each component connects.' },
  { id: 'Database Design', starterPrompt: 'Design the database schema (tables or collections, keys, and relationships) for my project.' },
  { id: 'Frontend & Backend', starterPrompt: 'Suggest a beginner-friendly folder structure and REST API endpoints for frontend and backend.' },
  { id: 'Coding & Debugging', starterPrompt: 'Walk me through implementing the core feature cleanly and avoiding common bugs.' },
  { id: 'Documentation & Report', starterPrompt: 'Give me a complete college project report outline including abstract, SRS, and testing chapters.' },
  { id: 'PPT & Hackathon Pitch', starterPrompt: 'Create a winning 8-slide hackathon presentation outline and likely judge Q&A answers.' },
];

// Safe React Markdown renderer (zero dangerouslySetInnerHTML)
const SafeMarkdownBlock: React.FC<{ content: string }> = ({ content }) => {
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null);

  const handleCopy = (code: string, idx: number) => {
    if (navigator?.clipboard?.writeText) {
      navigator.clipboard.writeText(code).catch(() => {});
    }
    setCopiedIdx(idx);
    setTimeout(() => setCopiedIdx((curr) => (curr === idx ? null : curr)), 1600);
  };

  const renderInline = (line: string): React.ReactNode[] => {
    const tokens: React.ReactNode[] = [];
    const regex = /(\*\*[^*]+\*\*|`[^`]+`)/g;
    let lastIndex = 0;
    let match: RegExpExecArray | null;
    let k = 0;
    while ((match = regex.exec(line)) !== null) {
      if (match.index > lastIndex) {
        tokens.push(line.slice(lastIndex, match.index));
      }
      const part = match[0];
      if (part.startsWith('**') && part.endsWith('**')) {
        tokens.push(
          <strong key={k++} className="font-semibold text-slate-900 dark:text-white">
            {part.slice(2, -2)}
          </strong>
        );
      } else if (part.startsWith('`') && part.endsWith('`')) {
        tokens.push(
          <code
            key={k++}
            className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-purple-700 dark:text-purple-300 font-mono text-[12px]"
          >
            {part.slice(1, -1)}
          </code>
        );
      }
      lastIndex = regex.lastIndex;
    }
    if (lastIndex < line.length) {
      tokens.push(line.slice(lastIndex));
    }
    return tokens;
  };

  const segments = content.split(/(```[\s\S]*?```)/g);

  return (
    <div className="space-y-2.5 text-sm leading-relaxed text-slate-700 dark:text-slate-200">
      {segments.map((seg, segIdx) => {
        if (seg.startsWith('```') && seg.endsWith('```')) {
          const inner = seg.slice(3, -3);
          const firstNewline = inner.indexOf('\n');
          const lang = firstNewline >= 0 ? inner.slice(0, firstNewline).trim() : '';
          const code = firstNewline >= 0 ? inner.slice(firstNewline + 1) : inner;
          return (
            <div
              key={segIdx}
              className="rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700 bg-slate-950 text-slate-100"
            >
              <div className="flex items-center justify-between px-3 py-1.5 bg-slate-900 border-b border-slate-800 text-[11px] text-slate-400">
                <span className="font-mono">{lang || 'code / diagram'}</span>
                <button
                  type="button"
                  onClick={() => handleCopy(code.trim(), segIdx)}
                  className="inline-flex items-center gap-1 text-slate-300 hover:text-white cursor-pointer"
                >
                  {copiedIdx === segIdx ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedIdx === segIdx ? 'Copied' : 'Copy'}</span>
                </button>
              </div>
              <pre className="p-3.5 overflow-x-auto text-xs font-mono leading-relaxed whitespace-pre">
                <code>{code.trim()}</code>
              </pre>
            </div>
          );
        }

        const lines = seg.split('\n');
        return (
          <div key={segIdx} className="space-y-1.5">
            {lines.map((line, i) => {
              const trimmed = line.trim();
              if (!trimmed) return null;
              if (trimmed.startsWith('### ')) {
                return (
                  <h4 key={i} className="text-sm font-semibold text-slate-900 dark:text-white pt-2">
                    {renderInline(trimmed.slice(4))}
                  </h4>
                );
              }
              if (trimmed.startsWith('## ')) {
                return (
                  <h3 key={i} className="text-base font-semibold text-blue-800 dark:text-blue-300 pt-2">
                    {renderInline(trimmed.slice(3))}
                  </h3>
                );
              }
              if (trimmed.startsWith('# ')) {
                return (
                  <h3 key={i} className="text-base font-bold text-slate-900 dark:text-white pt-2">
                    {renderInline(trimmed.slice(2))}
                  </h3>
                );
              }
              if (/^[-*]\s+/.test(trimmed)) {
                return (
                  <div key={i} className="flex items-start gap-2 pl-1">
                    <span className="text-purple-600 dark:text-purple-400 mt-1">•</span>
                    <span className="flex-1">{renderInline(trimmed.replace(/^[-*]\s+/, ''))}</span>
                  </div>
                );
              }
              if (/^\d+\.\s+/.test(trimmed)) {
                const match = trimmed.match(/^(\d+\.)\s+(.*)$/);
                return (
                  <div key={i} className="flex items-start gap-2 pl-1">
                    <span className="font-semibold text-blue-700 dark:text-blue-400 tabular-nums shrink-0">
                      {match?.[1]}
                    </span>
                    <span className="flex-1">{renderInline(match?.[2] || trimmed)}</span>
                  </div>
                );
              }
              return <p key={i}>{renderInline(trimmed)}</p>;
            })}
          </div>
        );
      })}
    </div>
  );
};

interface ProjectGuideChatProps {
  studentName: string;
  studentBranch: string;
  studentSemester: string;
  studentSkills: string[];
  savedProjects: SavedStudentProject[];
  activeProject: StudentProjectIdea | null;
  onSelectActiveProject: (project: StudentProjectIdea | null) => void;
}

export const ProjectGuideChat: React.FC<ProjectGuideChatProps> = ({
  studentName,
  studentBranch,
  studentSemester,
  studentSkills,
  savedProjects,
  activeProject,
  onSelectActiveProject,
}) => {
  const [topic, setTopic] = useState<ProjectGuideTopic>('Architecture & Diagrams');
  const [input, setInput] = useState('');
  const [messages, setMessages] = useState<ProjectGuideMessage[]>([]);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inflightRef = useRef(false);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, sending]);

  const sendMessage = async (textOverride?: string, topicOverride?: ProjectGuideTopic) => {
    const query = (textOverride ?? input).trim();
    const activeTopic = topicOverride ?? topic;
    if (!query || inflightRef.current) return;

    inflightRef.current = true;
    setSending(true);
    setError(null);
    if (!textOverride) setInput('');

    const userMsg: ProjectGuideMessage = {
      id: `u-${Date.now()}`,
      sender: 'user',
      text: query,
      timestamp: new Date().toISOString(),
    };

    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);

    try {
      const res = await askProjectGuide({
        message: query,
        history: messages.slice(-12).map((m) => ({ sender: m.sender, text: m.text })),
        topic: activeTopic,
        selectedProject: activeProject,
        studentContext: {
          name: studentName,
          branch: studentBranch,
          semester: studentSemester,
          skills: studentSkills,
        },
      });

      const assistantMsg: ProjectGuideMessage = {
        id: `a-${Date.now()}`,
        sender: 'assistant',
        text: res.reply,
        timestamp: new Date().toISOString(),
        suggestedQuestions: res.suggestedQuestions || [],
      };
      setMessages((prev) => [...prev, assistantMsg]);
    } catch (err: any) {
      setError(err?.message || 'Unable to reach AI Project Guide. Please try again.');
    } finally {
      setSending(false);
      inflightRef.current = false;
    }
  };

  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden flex flex-col">
      {/* Top Bar */}
      <div className="p-4 sm:p-5 border-b border-slate-200 dark:border-slate-800 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="space-y-0.5">
            <h2 className="text-lg font-semibold text-slate-900 dark:text-white">
              AI Project Guide &amp; Hackathon Mentor
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Beginner-friendly guidance for system architecture, database schemas, coding, debugging, reports, and hackathon pitches.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Active Project Selector */}
            <div className="flex items-center gap-2">
              <FolderKanban className="w-4 h-4 text-purple-600 dark:text-purple-400 shrink-0" />
              <select
                value={activeProject?.title || ''}
                onChange={(e) => {
                  const val = e.target.value;
                  if (!val) {
                    onSelectActiveProject(null);
                    return;
                  }
                  const found = savedProjects.find((p) => p.title === val);
                  if (found) onSelectActiveProject(found);
                }}
                aria-label="Select project context"
                className="max-w-[240px] px-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-800 dark:text-slate-200 focus:outline-none focus:border-blue-500"
              >
                <option value="">General Project Mode</option>
                {activeProject && !savedProjects.some((p) => p.title === activeProject.title) && (
                  <option value={activeProject.title}>{activeProject.title}</option>
                )}
                {savedProjects.map((p) => (
                  <option key={p.id} value={p.title}>
                    {p.title}
                  </option>
                ))}
              </select>
            </div>

            {messages.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setMessages([]);
                  setError(null);
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Clear</span>
              </button>
            )}
          </div>
        </div>

        {/* Focus Topic Buttons */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
          {GUIDE_TOPICS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTopic(t.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                topic === t.id
                  ? 'bg-purple-600 text-white'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-blue-50 dark:hover:bg-slate-700'
              }`}
            >
              {t.id}
            </button>
          ))}
        </div>
      </div>

      {/* Active Project Context Banner */}
      {activeProject && (
        <div className="px-4 sm:px-5 py-2.5 bg-blue-50/70 dark:bg-blue-950/30 border-b border-blue-100 dark:border-blue-900/60 flex items-center justify-between gap-3 text-xs">
          <div className="truncate text-blue-900 dark:text-blue-200">
            <span className="font-semibold">Project Context:</span> {activeProject.title}
            {activeProject.technologiesAndTools.length > 0
              ? ` · ${activeProject.technologiesAndTools.slice(0, 4).join(', ')}`
              : ''}
          </div>
          <button
            type="button"
            onClick={() => onSelectActiveProject(null)}
            className="text-blue-700 dark:text-blue-300 hover:underline shrink-0 cursor-pointer"
          >
            Detach
          </button>
        </div>
      )}

      {/* Messages Area */}
      <div className="p-4 sm:p-5 min-h-[380px] max-h-[560px] overflow-y-auto space-y-4 bg-slate-50/50 dark:bg-slate-950/30">
        {messages.length === 0 ? (
          <div className="py-6 space-y-5 max-w-2xl mx-auto">
            <div className="text-center space-y-1.5">
              <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-blue-600 to-purple-600 text-white flex items-center justify-center mx-auto">
                <Bot className="w-5 h-5" />
              </div>
              <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                How can I help build your project today?
              </h3>
              <p className="text-sm text-slate-600 dark:text-slate-400">
                Choose a quick starter below or ask anything about architecture, database design, debugging, documentation, or pitching.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {GUIDE_TOPICS.slice(0, 6).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setTopic(item.id);
                    sendMessage(
                      activeProject
                        ? `${item.starterPrompt} (For my project: "${activeProject.title}")`
                        : item.starterPrompt,
                      item.id
                    );
                  }}
                  className="text-left p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-blue-400 dark:hover:border-blue-500 transition-colors cursor-pointer"
                >
                  <p className="text-xs font-semibold text-blue-700 dark:text-blue-400">{item.id}</p>
                  <p className="text-xs text-slate-600 dark:text-slate-300 mt-1 line-clamp-2">
                    {item.starterPrompt}
                  </p>
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((msg) => (
            <div
              key={msg.id}
              className={`flex gap-3 ${msg.sender === 'user' ? 'justify-end' : 'justify-start'}`}
            >
              {msg.sender === 'assistant' && (
                <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-blue-600 to-purple-600 text-white flex items-center justify-center shrink-0 mt-0.5">
                  <Bot className="w-4 h-4" />
                </div>
              )}

              <div
                className={`max-w-[88%] sm:max-w-[82%] rounded-2xl px-4 py-3 ${
                  msg.sender === 'user'
                    ? 'bg-blue-600 text-white text-sm leading-relaxed'
                    : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800'
                }`}
              >
                {msg.sender === 'user' ? (
                  <p className="whitespace-pre-wrap">{msg.text}</p>
                ) : (
                  <div className="space-y-3">
                    <SafeMarkdownBlock content={msg.text} />
                    {msg.suggestedQuestions && msg.suggestedQuestions.length > 0 && (
                      <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap gap-2">
                        {msg.suggestedQuestions.map((q, idx) => (
                          <button
                            key={idx}
                            type="button"
                            disabled={sending}
                            onClick={() => sendMessage(q)}
                            className="text-left px-3 py-1.5 rounded-lg text-xs font-medium bg-purple-50 dark:bg-purple-950/40 text-purple-700 dark:text-purple-300 hover:bg-purple-100 dark:hover:bg-purple-900/50 transition-colors cursor-pointer disabled:opacity-50"
                          >
                            {q}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {msg.sender === 'user' && (
                <div className="w-8 h-8 rounded-lg bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-200 flex items-center justify-center shrink-0 mt-0.5">
                  <User className="w-4 h-4" />
                </div>
              )}
            </div>
          ))
        )}

        {sending && (
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-blue-600 to-purple-600 text-white flex items-center justify-center shrink-0">
              <Loader2 className="w-4 h-4 animate-spin" />
            </div>
            <div className="px-4 py-2.5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
              Drafting a clear step-by-step explanation...
            </div>
          </div>
        )}

        {error && (
          <div className="bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900 rounded-xl p-3 flex items-center gap-2 text-xs text-rose-800 dark:text-rose-200">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <div ref={bottomRef} />
      </div>

      {/* Input Bar */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          sendMessage();
        }}
        className="p-3.5 sm:p-4 bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 flex gap-2.5"
      >
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={`Ask about ${topic.toLowerCase()}...`}
          className="flex-1 px-4 py-2.5 text-base sm:text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-blue-500"
        />
        <button
          type="submit"
          disabled={sending || !input.trim()}
          className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-sm font-semibold bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
          <span className="hidden sm:inline">Send</span>
        </button>
      </form>
    </div>
  );
};
