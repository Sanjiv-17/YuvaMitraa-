import React, { useState, useRef, useEffect, useCallback } from 'react';
import {
  Bot,
  Sparkles,
  FileText,
  Mic,
  Compass,
  Send,
  Volume2,
  VolumeX,
  RotateCcw,
  Loader2,
  CheckCircle2,
  ArrowRight,
  Copy,
  Check,
  PlusCircle,
  Briefcase,
  BookOpen,
  TrendingUp,
  History,
  MessageSquare,
  Trash2,
  ExternalLink,
  Code2,
  CheckCheck,
  Target,
  AlertCircle,
  Paperclip,
  X,
  ShieldCheck,
  Globe,
  FileCheck,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import {
  askStudyAssistantDetailed,
  requestTtsAudio,
  transcribeAudioApi,
  fetchPersonalizedRecommendations,
  generatePersonalizedLearningPlan,
  uploadResumeApi,
  VerifiedOpportunityCard,
  RecommendedCourseCard,
  MentorFocusMode,
  MentorDifficulty,
  MentorLanguage,
} from '../../services/api';
import {
  auth,
  getUserMentorChatsFromFirestore,
  saveUserMentorChatToFirestore,
  deleteUserMentorChatFromFirestore,
  deleteAllUserMentorChatsFromFirestore,
  saveExtractedResumeToFirestore,
  MentorChatSessionRecord,
} from '../../services/firebase';
import { extractPdfResumeText } from '../../utils/resumeParser';
import { ResumeBuilder } from '../resume/ResumeBuilder';
import { MockInterview } from '../interview/MockInterview';
import { CareerRoadmap } from '../roadmap/CareerRoadmap';

interface ChatMessage {
  id: string;
  sender: 'user' | 'assistant';
  text: string;
  time: string;
  language?: string;
  suggestedQuestions?: string[];
  opportunities?: VerifiedOpportunityCard[];
  recommendedCourses?: RecommendedCourseCard[];
  relatedOpportunities?: string[];
  attachmentName?: string;
  isError?: boolean;
}

interface ChatSession {
  id: string;
  userId?: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  messages: ChatMessage[];
  language: MentorLanguage;
  focusMode?: MentorFocusMode;
}

const SUPPORTED_LANGUAGES: Array<{ id: MentorLanguage; label: string; native: string; speechCode: string }> = [
  { id: 'English', label: 'English', native: 'English', speechCode: 'en-IN' },
  { id: 'Kannada', label: 'Kannada', native: 'ಕನ್ನಡ', speechCode: 'kn-IN' },
  { id: 'Hindi', label: 'Hindi', native: 'हिन्दी', speechCode: 'hi-IN' },
  { id: 'Tamil', label: 'Tamil', native: 'தமிழ்', speechCode: 'ta-IN' },
  { id: 'Telugu', label: 'Telugu', native: 'తెలుగు', speechCode: 'te-IN' },
  { id: 'Marathi', label: 'Marathi', native: 'मराठी', speechCode: 'mr-IN' },
];

const DIFFICULTY_OPTIONS: MentorDifficulty[] = ['Beginner', 'Intermediate', 'Advanced'];

const FOCUS_MODES: Array<{ id: MentorFocusMode; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'guidance', label: 'Career Guidance', icon: Compass },
  { id: 'resume', label: 'Resume & Job Fit', icon: FileText },
  { id: 'interview', label: 'Mock Interview', icon: Mic },
  { id: 'communication', label: 'Communication Coach', icon: MessageSquare },
  { id: 'career-path', label: 'Skill Roadmap & Courses', icon: TrendingUp },
];

const FOCUS_PROMPTS_ENGLISH: Record<MentorFocusMode, string[]> = {
  guidance: [
    'Which verified internships match my skills and education?',
    'Give me a 30-day internship readiness plan based on my profile',
    'Which skills am I missing for my target roles?',
    'How can I build a strong portfolio as a student?',
  ],
  resume: [
    'Analyze my resume: extract technical & soft skills and point out weak areas',
    'Check if my resume is suitable for my selected verified opening',
    'Rewrite my weakest resume project bullet into strong STAR format',
    'What keywords are missing from my resume for fresher tech roles?',
  ],
  interview: [
    'Start a technical mock interview for my target role (ask Question 1)',
    'Ask me an HR behavioral interview question and score my answer',
    'Ask a project deep-dive question based on my skills',
    'Give me 5 high-frequency campus interview questions with STAR tips',
  ],
  communication: [
    'Correct my grammar and improve this self-introduction: "Myself I am final year student looking internship"',
    'Write a crisp 60-second interview self-introduction tailored to my profile',
    'Draft a short, professional recruiter outreach email for an internship',
    'Roleplay a 2-minute HR screening call and correct my sentences',
  ],
  'career-path': [
    'Recommend the best YuvaMitraa courses for my skill gaps',
    'Build a step-by-step skill learning roadmap for my career goals',
    'Suggest 2 practical projects I can build in 3 weeks to stand out',
    'Compare Frontend, Backend, and AI/Data career paths for Indian freshers',
  ],
};

const QUICK_PROMPTS_REGIONAL: Partial<Record<MentorLanguage, string[]>> = {
  Kannada: [
    'ನನ್ನ ಪ್ರೊಫೈಲ್‌ಗೆ ಸೂಕ್ತವಾದ ಇಂಟರ್ನ್‌ಶಿಪ್‌ಗಳು ಯಾವುವು?',
    'ನನ್ನ ರೆಸ್ಯೂಮೆ ವಿಶ್ಲೇಷಿಸಿ ಮತ್ತು ಸುಧಾರಣೆಗೆ ಸಲಹೆ ನೀಡಿ',
    'ನನ್ನ ಗುರಿ ಹುದ್ದೆಗೆ ಮಾಕ್ ಇಂಟರ್ವ್ಯೂ (Mock Interview) ಪ್ರಶ್ನೆ ಕೇಳಿ',
    'ಇಂಟರ್ವ್ಯೂಗಾಗಿ 60 ಸೆಕೆಂಡುಗಳ ಸ್ವ-ಪರಿಚಯ (Self-Introduction) ಸಿದ್ಧಪಡಿಸಿ',
  ],
  Hindi: [
    'मेरी प्रोफ़ाइल और स्किल्स के हिसाब से कौन सी इंटर्नशिप सही है?',
    'मेरा रेज़्यूमे चेक करें और सुधार के 5 ठोस सुझाव दें',
    'मेरे टारगेट रोल के लिए एक मॉक इंटरव्यू प्रश्न पूछें',
    'इंटरव्यू के लिए 60 सेकंड का सेल्फ-इंट्रोडक्शन तैयार करें',
  ],
  Tamil: [
    'என் திறன்களுக்கு ஏற்ற இன்டர்ன்ஷிப் வாய்ப்புகள் எவை?',
    'என் ரெஸ்யூமை மேம்படுத்த முக்கிய ஆலோசனைகள் தாருங்கள்',
    'என் இலக்கு பணிக்கு ஒரு மாக் இன்டர்வியூ கேள்வி கேளுங்கள்',
  ],
  Telugu: [
    'నా నైపుణ్యాలకు సరిపోయే ఇంటర్న్‌షిప్ అవకాశాలు ఏవి?',
    'నా రెజ్యూమెను మెరుగుపరచడానికి సూచనలు ఇవ్వండి',
    'నా టార్గెట్ రోల్ కోసం ఒక మాక్ ఇంటర్వ్యూ ప్రశ్న అడగండి',
  ],
  Marathi: [
    'माझ्या प्रोफाईलनुसार योग्य इंटर्नशिप संधी कोणत्या आहेत?',
    'माझा रेझ्युमे सुधारण्यासाठी महत्त्वाच्या टिप्स द्या',
    'माझ्या टार्गेट रोलसाठी मॉक इंटरव्ह्यू प्रश्न विचारा',
  ],
};

function isSafeHttpUrl(url?: string): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function getWelcomeText(lang: MentorLanguage, name: string): string {
  const firstName = name ? name.split(' ')[0] : 'Student';
  if (lang === 'Kannada') {
    return `ನಮಸ್ಕಾರ ${firstName}! ನಾನು ನಿಮ್ಮ **YuvaMitraa AI Career Mentor**.

ನಿಮ್ಮ ಪ್ರೊಫೈಲ್, ಕೌಶಲ್ಯ ಮತ್ತು ರೆಸ್ಯೂಮೆ ಆಧಾರದ ಮೇಲೆ ನಾನು ನಿಮಗೆ ಸಹಾಯ ಮಾಡಬಲ್ಲೆ:
• **ಕರಿಯರ್ ಮಾರ್ಗದರ್ಶನ & ಇಂಟರ್ನ್‌ಶಿಪ್‌ಗಳು**: ಪರಿಶೀಲಿಸಿದ (Verified) ಅವಕಾಶಗಳು ಮಾತ್ರ
• **ರೆಸ್ಯೂಮೆ ವಿಶ್ಲೇಷಣೆ & Job Fit**: PDF ರೆಸ್ಯೂಮೆ ಅಪ್‌ಲೋಡ್ ಮಾಡಿ ಕೌಶಲ್ಯ ಮತ್ತು ಕೊರತೆಗಳನ್ನು ತಿಳಿಯಿರಿ
• **ಮಾಕ್ ಇಂಟರ್ವ್ಯೂ**: Beginner / Intermediate / Advanced ಹಂತಗಳಲ್ಲಿ ಸ್ಕೋರ್ ಮತ್ತು STAR ಉತ್ತರಗಳು
• **ಸಂವಹನ ತರಬೇತಿ**: ವ್ಯಾಕರಣ ತಿದ್ದುಪಡಿ, ಸ್ವ-ಪರಿಚಯ ಮತ್ತು ಪ್ರೊಫೆಷನಲ್ ಇಮೇಲ್‌ಗಳು

ಕೆಳಗಿನ ಮೋಡ್ ಆಯ್ಕೆಮಾಡಿ ಅಥವಾ ಕನ್ನಡ ಅಥವಾ ಇಂಗ್ಲಿಷ್‌ನಲ್ಲಿ ನಿಮ್ಮ ಪ್ರಶ್ನೆ ಕೇಳಿ!`;
  }
  if (lang === 'Hindi') {
    return `नमस्ते ${firstName}! मैं आपका **YuvaMitraa AI Career Mentor** हूँ।

आपकी प्रोफ़ाइल, स्किल्स और रेज़्यूमे के आधार पर मैं आपकी मदद कर सकता हूँ:
• **करियर गाइडेंस और इंटर्नशिप**: केवल वेरिफ़ाइड अवसरों के आधार पर सलाह
• **रेज़्यूमे एनालिसिस और जॉब-फिट**: PDF रेज़्यूमे अपलोड करके स्किल गैप और सुधार जानें
• **मॉक इंटरव्यू**: Beginner / Intermediate / Advanced स्तर पर स्कोर और STAR उत्तर
• **कम्युनिकेशन कोच**: ग्रामर सुधार, सेल्फ-इंट्रोडक्शन और प्रोफेशनल ईमेल

नीचे से मोड चुनें या हिन्दी या अंग्रेज़ी में अपना सवाल पूछें!`;
  }
  return `Namaste ${firstName}! I am your **YuvaMitraa AI Career Mentor**, personalized to your profile, skills, courses, and resume.

Pick a focus mode below or ask me directly:
• **Career Guidance & Opportunities**: Profile-matched advice using only live verified openings
• **Resume & Job Fit**: Attach your PDF resume (paperclip icon) or use your saved resume to analyze skills and job suitability
• **Mock Interview**: Interactive Technical & HR interviews at Beginner, Intermediate, or Advanced difficulty with scoring and STAR answers
• **Communication Coach**: Grammar fixes with explanations, interview self-introductions, and recruiter emails
• **Skill Roadmap & Courses**: Step-by-step plans linked to real YuvaMitraa courses and projects

Ask in English, ಕನ್ನಡ, हिन्दी, தமிழ், తెలుగు, or मराठी!`;
}

export const AIAssistantSection: React.FC<{
  initialSubTab?: 'chat' | 'guidance' | 'resume' | 'interview' | 'learning' | 'roadmap';
}> = ({ initialSubTab = 'chat' }) => {
  const {
    user,
    updateUser,
    authToken,
    language: appLanguage,
    courses,
    jobs,
    setActiveTab,
    setSelectedJobForDetail,
    setSelectedCourseForPlayer,
  } = useApp();

  const [activeSubTab, setActiveSubTab] = useState<'chat' | 'guidance' | 'resume' | 'interview' | 'learning' | 'roadmap'>(
    initialSubTab
  );

  useEffect(() => {
    setActiveSubTab(initialSubTab);
  }, [initialSubTab]);

  const initialLang: MentorLanguage =
    appLanguage === 'Kannada' ? 'Kannada' : appLanguage === 'Hindi' ? 'Hindi' : 'English';

  const [chatLanguage, setChatLanguage] = useState<MentorLanguage>(initialLang);
  const [chatFocusMode, setChatFocusMode] = useState<MentorFocusMode>('guidance');
  const [interviewDifficulty, setInterviewDifficulty] = useState<MentorDifficulty>('Intermediate');

  // Inline PDF resume attachment & optional verified opportunity selector for job-fit checks in chat
  const [attachedResumeText, setAttachedResumeText] = useState<string>('');
  const [attachedResumeFileName, setAttachedResumeFileName] = useState<string>('');
  const [isUploadingChatResume, setIsUploadingChatResume] = useState(false);
  const [chatResumeNotice, setChatResumeNotice] = useState<string | null>(null);
  const [selectedOpportunityId, setSelectedOpportunityId] = useState<string>('');
  const chatResumeInputRef = useRef<HTMLInputElement>(null);

  const storageKey = `ym_chat_sessions_${user.id || 'guest'}`;
  const planTasksStorageKey = `ym_chat_sessions_plan_${user.id || 'guest'}`;

  // Build PII-free, richly personalized context strictly from the authenticated user's profile
  const getSanitizedUserContext = useCallback(() => {
    const resumeTextSource = attachedResumeText || user.resumeText || '';
    const resumeFileNameSource = attachedResumeFileName || user.resumeFileName || '';
    return {
      name: user.name ? user.name.split(' ')[0] : 'Student',
      role: user.role,
      college: user.college,
      institution: user.institution,
      branch: user.branch,
      course: user.course,
      education: user.education,
      studyYear: user.studyYear,
      graduationYear: user.graduationYear,
      cgpa: user.cgpa,
      skills: user.skills || [],
      nonTechnicalSkills: user.nonTechnicalSkills || [],
      interests: user.interests || [],
      preferredRoles: user.preferredRoles || [],
      preferredDomain: user.preferredDomain,
      preferredLocation: user.preferredLocation,
      workModePreference: user.workModePreference,
      careerGoals: user.careerGoals,
      projects: (user.projects || []).map((p) => ({
        id: p.id,
        title: p.title,
        description: p.description,
        technologies: p.technologies,
      })),
      enrolledCourses: (user.enrolledCourses || []).map((ec) => ({
        courseId: ec.courseId,
        completedModuleIds: ec.completedModuleIds,
        passed: ec.passed,
        finalScore: ec.finalScore,
      })),
      location: user.location,
      currentRole: user.currentRole,
      yearsOfExperience: user.yearsOfExperience,
      resumeFileName: resumeFileNameSource || undefined,
      resumeExcerpt: resumeTextSource ? resumeTextSource.slice(0, 6000) : undefined,
    };
  }, [user, attachedResumeText, attachedResumeFileName]);

  const availableCoursesPayload: RecommendedCourseCard[] = courses.map((c) => ({
    id: c.id,
    title: c.title,
    category: c.category,
    level: c.level,
    durationHours: c.durationHours,
  }));

  const [sessions, setSessions] = useState<ChatSession[]>(() => {
    try {
      const saved = localStorage.getItem(storageKey);
      if (saved) return JSON.parse(saved);
    } catch {}
    return [];
  });

  const [currentSessionId, setCurrentSessionId] = useState<string>(() => `session-${Date.now()}`);
  const [currentSessionCreatedAt, setCurrentSessionCreatedAt] = useState<string>(() => new Date().toISOString());

  const [messages, setMessages] = useState<ChatMessage[]>(() => [
    {
      id: `msg-${Date.now()}`,
      sender: 'assistant',
      text: getWelcomeText(initialLang, user.name),
      time: 'Just now',
      language: initialLang,
    },
  ]);

  const [inputText, setInputText] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [speakingMessageId, setSpeakingMessageId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [copiedCodeIndex, setCopiedCodeIndex] = useState<string | null>(null);
  const [showHistoryDrawer, setShowHistoryDrawer] = useState(false);
  const [showClearConfirm, setShowClearConfirm] = useState(false);
  const [isSyncingHistory, setIsSyncingHistory] = useState(false);

  // Recommendations state (for Guidance tab)
  const [recommendations, setRecommendations] = useState<any[]>([]);
  const [isLoadingRecs, setIsLoadingRecs] = useState(false);
  const [recsError, setRecsError] = useState<string | null>(null);

  // Skill plan state (for Learning tab)
  const [learningPlanTarget, setLearningPlanTarget] = useState(user.preferredRoles?.[0] || 'Frontend React Developer');
  const [learningHours, setLearningHours] = useState(10);
  const [learningPlan, setLearningPlan] = useState<any | null>(null);
  const [isLoadingPlan, setIsLoadingPlan] = useState(false);
  const [planError, setPlanError] = useState<string | null>(null);
  const [completedTasks, setCompletedTasks] = useState<string[]>([]);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const recognitionRef = useRef<any>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const audioPlayerRef = useRef<HTMLAudioElement | null>(null);
  const sendingRef = useRef(false);
  const prevUserIdRef = useRef<string>(user.id || '');

  // Strictly isolate chat history & state whenever the authenticated user UID changes
  useEffect(() => {
    let cancelled = false;
    const uid = user.id || '';

    // Reset active view if user switched
    if (prevUserIdRef.current !== uid) {
      prevUserIdRef.current = uid;
      setCurrentSessionId(`session-${Date.now()}`);
      setCurrentSessionCreatedAt(new Date().toISOString());
      setMessages([
        {
          id: `msg-${Date.now()}`,
          sender: 'assistant',
          text: getWelcomeText(chatLanguage, user.name),
          time: 'Just now',
          language: chatLanguage,
        },
      ]);
      setAttachedResumeText('');
      setAttachedResumeFileName('');
      setSelectedOpportunityId('');
      setChatResumeNotice(null);
      setRecommendations([]);
      setLearningPlan(null);
      setLearningPlanTarget(user.preferredRoles?.[0] || 'Frontend React Developer');
    }

    // Load UID-scoped local cache immediately for instant rendering
    try {
      const saved = localStorage.getItem(storageKey);
      setSessions(saved ? JSON.parse(saved) : []);
    } catch {
      setSessions([]);
    }

    try {
      const savedPlanTasks = localStorage.getItem(planTasksStorageKey);
      setCompletedTasks(savedPlanTasks ? JSON.parse(savedPlanTasks) : []);
    } catch {
      setCompletedTasks([]);
    }

    // Hydrate from Firestore users/{uid}/mentorChats in the background if Firebase signed in
    if (uid && auth.currentUser?.uid === uid) {
      setIsSyncingHistory(true);
      getUserMentorChatsFromFirestore(uid)
        .then((remoteSessions) => {
          if (cancelled || !remoteSessions || remoteSessions.length === 0) return;
          setSessions((localPrev) => {
            const mergedMap = new Map<string, ChatSession>();
            for (const s of localPrev) {
              if (s?.id) mergedMap.set(s.id, s);
            }
            for (const rs of remoteSessions) {
              const existing = mergedMap.get(rs.id);
              const existingTime = existing ? new Date(existing.updatedAt || 0).getTime() : 0;
              const remoteTime = new Date(rs.updatedAt || 0).getTime();
              if (!existing || remoteTime >= existingTime) {
                mergedMap.set(rs.id, {
                  id: rs.id,
                  userId: uid,
                  title: rs.title,
                  language: rs.language,
                  focusMode: rs.focusMode,
                  messages: rs.messages as ChatMessage[],
                  createdAt: rs.createdAt,
                  updatedAt: rs.updatedAt,
                });
              }
            }
            const merged = Array.from(mergedMap.values())
              .sort((a, b) => new Date(b.updatedAt || 0).getTime() - new Date(a.updatedAt || 0).getTime())
              .slice(0, 15);
            try {
              localStorage.setItem(storageKey, JSON.stringify(merged));
            } catch {}
            return merged;
          });
        })
        .catch(() => {})
        .finally(() => {
          if (!cancelled) setIsSyncingHistory(false);
        });
    }

    return () => {
      cancelled = true;
    };
  }, [user.id, storageKey, planTasksStorageKey]);

  // Persist completed learning plan tasks strictly under UID-scoped cache
  useEffect(() => {
    try {
      localStorage.setItem(planTasksStorageKey, JSON.stringify(completedTasks));
    } catch {}
  }, [completedTasks, planTasksStorageKey]);

  // Auto-scroll on new message
  useEffect(() => {
    if (activeSubTab === 'chat') {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, isLoading, activeSubTab]);

  // Helper to persist a real conversation (with at least 1 user turn) to UID-scoped cache + Firestore
  const persistConversation = useCallback(
    (sessionId: string, createdAt: string, nextMessages: ChatMessage[], lang: MentorLanguage, mode: MentorFocusMode) => {
      const firstUserMsg = nextMessages.find((m) => m.sender === 'user');
      if (!firstUserMsg) return;

      const title =
        firstUserMsg.text.slice(0, 48) + (firstUserMsg.text.length > 48 ? '...' : '');
      const updatedAt = new Date().toISOString();

      const updatedSession: ChatSession = {
        id: sessionId,
        userId: user.id || undefined,
        title,
        createdAt,
        updatedAt,
        messages: nextMessages.slice(-50),
        language: lang,
        focusMode: mode,
      };

      setSessions((prev) => {
        const filtered = prev.filter((s) => s.id !== sessionId);
        const updated = [updatedSession, ...filtered].slice(0, 15);
        try {
          localStorage.setItem(storageKey, JSON.stringify(updated));
        } catch {}
        return updated;
      });

      if (user.id && auth.currentUser?.uid === user.id) {
        const record: MentorChatSessionRecord = {
          id: updatedSession.id,
          userId: user.id,
          title: updatedSession.title,
          language: updatedSession.language,
          focusMode: updatedSession.focusMode,
          messages: updatedSession.messages,
          createdAt: updatedSession.createdAt,
          updatedAt: updatedSession.updatedAt,
        };
        saveUserMentorChatToFirestore(user.id, record).catch(() => {});
      }
    },
    [user.id, storageKey]
  );

  // Speech Recognition Setup (Multilingual Indian locales)
  const activeSpeechCode =
    SUPPORTED_LANGUAGES.find((l) => l.id === chatLanguage)?.speechCode || 'en-IN';

  useEffect(() => {
    const SpeechRecognition = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (SpeechRecognition) {
      const recognition = new SpeechRecognition();
      recognition.continuous = false;
      recognition.interimResults = false;
      recognition.lang = activeSpeechCode;

      recognition.onresult = (event: any) => {
        const transcript = event.results[0][0].transcript;
        setInputText((prev) => (prev ? `${prev} ${transcript}` : transcript));
        setIsListening(false);
      };

      recognition.onerror = () => setIsListening(false);
      recognition.onend = () => setIsListening(false);

      recognitionRef.current = recognition;
    }
  }, [activeSpeechCode]);

  // Fetch Career Recommendations on Guidance tab click
  useEffect(() => {
    if (activeSubTab === 'guidance' && recommendations.length === 0) {
      loadRecommendations();
    }
  }, [activeSubTab]);

  const loadRecommendations = async () => {
    if (isLoadingRecs) return;
    setIsLoadingRecs(true);
    setRecsError(null);
    try {
      const recs = await fetchPersonalizedRecommendations(getSanitizedUserContext());
      setRecommendations(recs);
    } catch (err: any) {
      setRecsError(err?.message || 'Failed to load personalized job recommendations.');
    } finally {
      setIsLoadingRecs(false);
    }
  };

  const handleGenerateLearningPlan = async () => {
    if (isLoadingPlan) return;
    setIsLoadingPlan(true);
    setPlanError(null);
    try {
      const plan = await generatePersonalizedLearningPlan(
        learningPlanTarget,
        learningHours,
        chatLanguage,
        user.skills,
        courses.map((c) => ({ id: c.id, title: c.title })),
        getSanitizedUserContext()
      );
      setLearningPlan(plan);
    } catch (err: any) {
      setPlanError(err?.message || 'Failed to generate personalized learning plan.');
    } finally {
      setIsLoadingPlan(false);
    }
  };

  // Inline PDF Resume upload inside AI Career Mentor Chat
  const handleChatResumeUpload = async (file: File) => {
    if (!file || isUploadingChatResume) return;
    setIsUploadingChatResume(true);
    setChatResumeNotice(null);
    try {
      const extracted = await extractPdfResumeText(file);
      setAttachedResumeText(extracted.text);
      setAttachedResumeFileName(extracted.fileName);
      setChatFocusMode('resume');
      setChatResumeNotice(`Resume attached: ${extracted.fileName}`);

      // Sync uploaded resume securely to authenticated user's Firestore account if signed in
      if (auth.currentUser && auth.currentUser.uid === user.id) {
        saveExtractedResumeToFirestore(user.id, {
          fileName: extracted.fileName,
          text: extracted.text,
        })
          .then((saved) => {
            updateUser({
              resumeFileName: saved.fileName,
              resumeText: saved.text,
              resumeUpdatedAt: saved.updatedAt,
            });
            if (authToken) {
              uploadResumeApi(authToken, {
                resumeFileName: saved.fileName,
                resumeText: saved.text,
                resumeUpdatedAt: saved.updatedAt,
              }).catch(() => {});
            }
          })
          .catch(() => {});
      }
    } catch (err: any) {
      setChatResumeNotice(
        err?.message || 'Could not read PDF text. Please try a text-based PDF resume.'
      );
    } finally {
      setIsUploadingChatResume(false);
    }
  };

  const toggleListening = async () => {
    if (recognitionRef.current) {
      if (isListening) {
        recognitionRef.current.stop();
        setIsListening(false);
      } else {
        try {
          recognitionRef.current.start();
          setIsListening(true);
        } catch {
          setIsListening(false);
        }
      }
      return;
    }

    if (isListening && mediaRecorderRef.current) {
      mediaRecorderRef.current.stop();
      setIsListening(false);
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setMessages((prev) => [
        ...prev,
        {
          id: `msg-${Date.now()}`,
          sender: 'assistant',
          text: 'Voice input is not supported in this browser environment. Please type your message in the chat box.',
          time: 'Just now',
          language: chatLanguage,
        },
      ]);
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      audioChunksRef.current = [];
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) audioChunksRef.current.push(e.data);
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(audioChunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        if (blob.size === 0) return;
        setIsTranscribing(true);
        try {
          const reader = new FileReader();
          const base64: string = await new Promise((resolve, reject) => {
            reader.onloadend = () => {
              const result = String(reader.result || '');
              resolve(result.includes(',') ? result.split(',')[1] : result);
            };
            reader.onerror = () => reject(new Error('Audio read failed'));
            reader.readAsDataURL(blob);
          });
          const transcript = await transcribeAudioApi(base64, blob.type || 'audio/webm', chatLanguage);
          if (transcript) {
            setInputText((prev) => (prev ? `${prev} ${transcript}` : transcript));
          }
        } catch (err: any) {
          setMessages((prev) => [
            ...prev,
            {
              id: `msg-${Date.now()}`,
              sender: 'assistant',
              text: err?.message || 'Unable to transcribe audio. Please type your question.',
              time: 'Just now',
              language: chatLanguage,
              isError: true,
            },
          ]);
        } finally {
          setIsTranscribing(false);
        }
      };
      mediaRecorderRef.current = recorder;
      recorder.start();
      setIsListening(true);
    } catch {
      setMessages((prev) => [
        ...prev,
        {
          id: `msg-${Date.now()}`,
          sender: 'assistant',
          text: 'Microphone permission denied or unavailable. Please type your question.',
          time: 'Just now',
          language: chatLanguage,
          isError: true,
        },
      ]);
    }
  };

  const fallbackWebSpeech = (plainText: string) => {
    if ('speechSynthesis' in window) {
      const utterance = new SpeechSynthesisUtterance(plainText);
      utterance.lang = activeSpeechCode;
      utterance.rate = 1.0;
      utterance.onend = () => setSpeakingMessageId(null);
      utterance.onerror = () => setSpeakingMessageId(null);
      window.speechSynthesis.speak(utterance);
    } else {
      setSpeakingMessageId(null);
    }
  };

  const handleSpeakText = async (text: string, msgId: string) => {
    if (speakingMessageId === msgId) {
      if (audioPlayerRef.current) {
        audioPlayerRef.current.pause();
        audioPlayerRef.current = null;
      }
      if ('speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
      setSpeakingMessageId(null);
      return;
    }

    if (audioPlayerRef.current) {
      audioPlayerRef.current.pause();
      audioPlayerRef.current = null;
    }
    if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }

    setSpeakingMessageId(msgId);

    try {
      const cleanText = text.replace(/[*#_`]/g, '').slice(0, 350);
      const ttsResult = await requestTtsAudio(cleanText, chatLanguage);

      if (ttsResult && ttsResult.audioBase64) {
        const audioSrc = `data:${ttsResult.format || 'audio/wav'};base64,${ttsResult.audioBase64}`;
        const audio = new Audio(audioSrc);
        audioPlayerRef.current = audio;
        audio.onended = () => setSpeakingMessageId(null);
        audio.onerror = () => fallbackWebSpeech(cleanText);
        await audio.play();
        return;
      }
    } catch {
      // fallback to browser speech synthesis
    }

    fallbackWebSpeech(text.replace(/[*#_`]/g, '').slice(0, 350));
  };

  const getSelectedOppPayload = () => {
    if (!selectedOpportunityId) return null;
    const found = jobs.find((j) => j.id === selectedOpportunityId);
    if (!found) return null;
    return {
      id: found.id,
      title: found.title,
      company: found.company,
      location: found.location,
      stipend: found.stipend,
      eligibility: found.eligibility,
      requiredSkills: found.requiredSkills,
      description: found.description,
    };
  };

  const handleSendMessage = async (customQuery?: string) => {
    const textToSend = (customQuery || inputText).trim();
    if (!textToSend || isLoading || sendingRef.current) return;

    sendingRef.current = true;
    setInputText('');

    const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const userMsg: ChatMessage = {
      id: `usr-${Date.now()}`,
      sender: 'user',
      text: textToSend,
      time,
      attachmentName: attachedResumeFileName || undefined,
    };

    const nextWithUser = [...messages, userMsg];
    setMessages(nextWithUser);
    setIsLoading(true);

    try {
      const history = messages
        .filter((m) => !m.isError)
        .slice(-14)
        .map((m) => ({ sender: m.sender, text: m.text }));

      const res = await askStudyAssistantDetailed(
        textToSend,
        history,
        chatLanguage,
        getSanitizedUserContext(),
        chatFocusMode,
        {
          difficulty: interviewDifficulty,
          availableCourses: availableCoursesPayload,
          selectedOpportunity: getSelectedOppPayload(),
          attachedResumeText: attachedResumeText || undefined,
          attachedResumeFileName: attachedResumeFileName || undefined,
        }
      );

      const assistantMsg: ChatMessage = {
        id: `ast-${Date.now()}`,
        sender: 'assistant',
        text: res.reply,
        time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        language: res.language || chatLanguage,
        suggestedQuestions: res.suggestedQuestions,
        opportunities: res.opportunities,
        recommendedCourses: res.recommendedCourses,
        relatedOpportunities: res.relatedOpportunities,
      };

      const finalMessages = [...nextWithUser, assistantMsg];
      setMessages(finalMessages);
      persistConversation(
        currentSessionId,
        currentSessionCreatedAt,
        finalMessages,
        (res.language as MentorLanguage) || chatLanguage,
        chatFocusMode
      );
    } catch (err: any) {
      const errorMsg: ChatMessage = {
        id: `err-${Date.now()}`,
        sender: 'assistant',
        text: err?.message || 'Unable to reach the AI Career Mentor right now. Please try again.',
        time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        isError: true,
      };
      setMessages((prev) => [...prev, errorMsg]);
    } finally {
      sendingRef.current = false;
      setIsLoading(false);
    }
  };

  const handleRegenerate = async () => {
    if (isLoading || sendingRef.current || messages.length < 2) return;
    const lastUserMsg = [...messages].reverse().find((m) => m.sender === 'user');
    if (!lastUserMsg) return;

    sendingRef.current = true;
    const trimmedMessages =
      messages[messages.length - 1]?.sender === 'assistant'
        ? messages.slice(0, -1)
        : messages;
    setMessages(trimmedMessages);
    setIsLoading(true);

    try {
      const history = trimmedMessages
        .slice(0, -1)
        .filter((m) => !m.isError)
        .slice(-14)
        .map((m) => ({ sender: m.sender, text: m.text }));

      const res = await askStudyAssistantDetailed(
        lastUserMsg.text,
        history,
        chatLanguage,
        getSanitizedUserContext(),
        chatFocusMode,
        {
          difficulty: interviewDifficulty,
          availableCourses: availableCoursesPayload,
          selectedOpportunity: getSelectedOppPayload(),
          attachedResumeText: attachedResumeText || undefined,
          attachedResumeFileName: attachedResumeFileName || undefined,
        }
      );

      const assistantMsg: ChatMessage = {
        id: `ast-${Date.now()}`,
        sender: 'assistant',
        text: res.reply,
        time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        language: res.language || chatLanguage,
        suggestedQuestions: res.suggestedQuestions,
        opportunities: res.opportunities,
        recommendedCourses: res.recommendedCourses,
        relatedOpportunities: res.relatedOpportunities,
      };
      const finalMessages = [...trimmedMessages, assistantMsg];
      setMessages(finalMessages);
      persistConversation(
        currentSessionId,
        currentSessionCreatedAt,
        finalMessages,
        (res.language as MentorLanguage) || chatLanguage,
        chatFocusMode
      );
    } catch (err: any) {
      setMessages((prev) => [
        ...prev,
        {
          id: `err-${Date.now()}`,
          sender: 'assistant',
          text: err?.message || 'Failed to regenerate response. Please try again.',
          time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          isError: true,
        },
      ]);
    } finally {
      sendingRef.current = false;
      setIsLoading(false);
    }
  };

  const handleCopyMessage = (text: string, id: string) => {
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const handleCopyCode = (code: string, codeId: string) => {
    navigator.clipboard.writeText(code);
    setCopiedCodeIndex(codeId);
    setTimeout(() => setCopiedCodeIndex(null), 2000);
  };

  const handleStartNewChat = () => {
    const newId = `session-${Date.now()}`;
    setCurrentSessionId(newId);
    setCurrentSessionCreatedAt(new Date().toISOString());
    setMessages([
      {
        id: `msg-${Date.now()}`,
        sender: 'assistant',
        text: getWelcomeText(chatLanguage, user.name),
        time: 'Just now',
        language: chatLanguage,
      },
    ]);
    setShowHistoryDrawer(false);
  };

  const handleLoadSession = (session: ChatSession) => {
    setCurrentSessionId(session.id);
    setCurrentSessionCreatedAt(session.createdAt || session.updatedAt || new Date().toISOString());
    setMessages(session.messages);
    setChatLanguage(session.language || 'English');
    if (session.focusMode) setChatFocusMode(session.focusMode);
    setShowHistoryDrawer(false);
  };

  const handleDeleteSession = (sessionId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    const updated = sessions.filter((s) => s.id !== sessionId);
    setSessions(updated);
    try {
      localStorage.setItem(storageKey, JSON.stringify(updated));
    } catch {}
    if (user.id && auth.currentUser?.uid === user.id) {
      deleteUserMentorChatFromFirestore(user.id, sessionId).catch(() => {});
    }
    if (currentSessionId === sessionId) {
      handleStartNewChat();
    }
  };

  const handleDeleteAllHistory = () => {
    const idsToDelete = sessions.map((s) => s.id);
    setSessions([]);
    try {
      localStorage.removeItem(storageKey);
    } catch {}
    if (user.id && auth.currentUser?.uid === user.id && idsToDelete.length > 0) {
      deleteAllUserMentorChatsFromFirestore(user.id, idsToDelete).catch(() => {});
    }
    handleStartNewChat();
    setShowClearConfirm(false);
  };

  const handleConfirmClearChat = () => {
    handleStartNewChat();
    setShowClearConfirm(false);
  };

  // Safe inline Markdown parser (bold, inline code, safe https/http links — zero raw HTML injection)
  const renderInlineMarkdown = (str: string): React.ReactNode[] => {
    const tokenRegex = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\(https?:\/\/[^\s)]+\))/g;
    const segments = str.split(tokenRegex);

    return segments.map((seg, idx) => {
      if (seg.startsWith('**') && seg.endsWith('**') && seg.length > 4) {
        return (
          <strong key={idx} className="font-bold text-slate-900 dark:text-white">
            {seg.slice(2, -2)}
          </strong>
        );
      }
      if (seg.startsWith('`') && seg.endsWith('`') && seg.length > 2) {
        return (
          <code
            key={idx}
            className="px-1.5 py-0.5 rounded-md bg-slate-200/80 dark:bg-slate-700 text-slate-900 dark:text-orange-200 font-mono text-[11px]"
          >
            {seg.slice(1, -1)}
          </code>
        );
      }
      const linkMatch = seg.match(/^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/);
      if (linkMatch && isSafeHttpUrl(linkMatch[2])) {
        return (
          <a
            key={idx}
            href={linkMatch[2]}
            target="_blank"
            rel="noopener noreferrer"
            className="text-[#0284C7] hover:underline font-semibold inline-flex items-center gap-0.5"
          >
            <span>{linkMatch[1]}</span>
            <ExternalLink className="w-3 h-3 inline" />
          </a>
        );
      }
      return <React.Fragment key={idx}>{seg}</React.Fragment>;
    });
  };

  // Render Rich Structured Markdown Message Body safely
  const renderMessageContent = (text: string, msgId: string) => {
    const parts = text.split(/(```[\s\S]*?```)/g);

    return (
      <div className="space-y-2 text-xs sm:text-sm leading-relaxed break-words">
        {parts.map((part, idx) => {
          if (part.startsWith('```') && part.endsWith('```')) {
            const raw = part.slice(3, -3);
            const firstLineBreak = raw.indexOf('\n');
            const lang = firstLineBreak !== -1 ? raw.slice(0, firstLineBreak).trim() : '';
            const code = firstLineBreak !== -1 ? raw.slice(firstLineBreak + 1) : raw;
            const codeKey = `${msgId}-code-${idx}`;

            return (
              <div
                key={idx}
                className="my-3 rounded-2xl overflow-hidden border border-slate-700/60 bg-slate-900 text-slate-100 font-mono text-xs"
              >
                <div className="flex items-center justify-between px-3.5 py-1.5 bg-slate-800/80 border-b border-slate-700/60 text-[11px] text-slate-400">
                  <span className="flex items-center gap-1.5">
                    <Code2 className="w-3.5 h-3.5 text-[#FF7A00]" />
                    <span className="uppercase font-semibold">{lang || 'CODE'}</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => handleCopyCode(code.trim(), codeKey)}
                    className="flex items-center gap-1 hover:text-white transition-colors cursor-pointer"
                  >
                    {copiedCodeIndex === codeKey ? (
                      <>
                        <CheckCheck className="w-3.5 h-3.5 text-emerald-400" />
                        <span className="text-emerald-400 font-bold">Copied!</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>Copy</span>
                      </>
                    )}
                  </button>
                </div>
                <pre className="p-3.5 overflow-x-auto text-[11px] sm:text-xs font-mono leading-relaxed text-emerald-300">
                  {code.trim()}
                </pre>
              </div>
            );
          }

          const lines = part.split('\n');
          return (
            <div key={idx} className="space-y-1">
              {lines.map((line, lIdx) => {
                const trimmed = line.trim();
                if (!trimmed) return <div key={lIdx} className="h-1.5" />;

                // Markdown Headings (#, ##, ###)
                const h3Match = trimmed.match(/^###\s+(.+)$/);
                if (h3Match) {
                  return (
                    <h4 key={lIdx} className="text-xs sm:text-sm font-extrabold text-slate-900 dark:text-white pt-2 pb-0.5">
                      {renderInlineMarkdown(h3Match[1])}
                    </h4>
                  );
                }
                const h2Match = trimmed.match(/^#{1,2}\s+(.+)$/);
                if (h2Match) {
                  return (
                    <h3
                      key={lIdx}
                      className="text-sm sm:text-base font-black text-slate-900 dark:text-white pt-2.5 pb-1 border-b border-slate-200/70 dark:border-slate-700/70"
                    >
                      {renderInlineMarkdown(h2Match[1])}
                    </h3>
                  );
                }

                // Bullet points
                if (trimmed.startsWith('• ') || trimmed.startsWith('- ') || trimmed.startsWith('* ')) {
                  return (
                    <div key={lIdx} className="flex items-start gap-2 pl-1 my-1">
                      <span className="text-[#FF7A00] mt-0.5 shrink-0 font-bold">•</span>
                      <span className="flex-1">{renderInlineMarkdown(trimmed.replace(/^[-•*]\s*/, ''))}</span>
                    </div>
                  );
                }

                // Numbered steps
                if (/^\d+\.\s/.test(trimmed)) {
                  const match = trimmed.match(/^(\d+\.)\s*(.*)$/);
                  return (
                    <div key={lIdx} className="flex items-start gap-2 pl-1 my-1">
                      <span className="font-bold text-[#FF7A00] shrink-0">{match?.[1]}</span>
                      <span className="flex-1">{renderInlineMarkdown(match?.[2] || '')}</span>
                    </div>
                  );
                }

                return <p key={lIdx}>{renderInlineMarkdown(trimmed)}</p>;
              })}
            </div>
          );
        })}
      </div>
    );
  };

  const currentPrompts =
    chatLanguage !== 'English' && QUICK_PROMPTS_REGIONAL[chatLanguage]
      ? QUICK_PROMPTS_REGIONAL[chatLanguage]!
      : FOCUS_PROMPTS_ENGLISH[chatFocusMode];

  const activeResumeLabel = attachedResumeFileName || user.resumeFileName || '';

  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      {/* Header & Sub-Navigation */}
      <div className="bg-white dark:bg-slate-900 p-4 sm:p-6 rounded-3xl border border-slate-200/80 dark:border-slate-800 shadow-xs">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-5">
          <div>
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-orange-50 dark:bg-orange-950/40 text-[#FF7A00] text-xs font-semibold uppercase tracking-wider mb-2">
              <Sparkles className="w-3.5 h-3.5" />
              <span>Personalized AI Career Mentor</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-white tracking-tight flex items-center gap-2">
              <span>YuvaMitraa AI Career Mentor</span>
            </h1>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1">
              Your 24/7 intelligent mentor powered by your real profile, saved resume, verified live opportunities, and YuvaMitraa courses.
            </p>
          </div>

          {/* Authenticated User Context Snapshot Badge */}
          <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200/70 dark:border-slate-700/60 flex items-center gap-3 shrink-0">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-[#FF7A00] to-amber-500 text-white flex items-center justify-center font-bold text-sm shadow-xs">
              {(user.name || 'Y').charAt(0)}
            </div>
            <div className="text-left text-xs">
              <div className="font-bold text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                <span>{user.name}</span>
                <span className="text-[10px] text-emerald-700 dark:text-emerald-300 font-bold bg-emerald-50 dark:bg-emerald-950/60 px-1.5 py-0.5 rounded">
                  {user.skills?.length || 0} skills
                </span>
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-[220px]">
                {user.branch || user.course || user.education || user.role}
                {activeResumeLabel ? ` • Resume linked` : ''}
              </div>
            </div>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="flex items-center gap-2 overflow-x-auto pb-1 scrollbar-none border-t border-slate-100 dark:border-slate-800 pt-4">
          <button
            type="button"
            onClick={() => setActiveSubTab('chat')}
            className={`flex items-center gap-2 px-4 py-2.5 rounded-2xl text-xs sm:text-sm font-semibold transition-all shrink-0 cursor-pointer ${
              activeSubTab === 'chat'
                ? 'bg-[#FF7A00] text-white shadow-md shadow-orange-500/20'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <Bot className="w-4 h-4" />
            <span>AI Career Chat &amp; Voice</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveSubTab('guidance')}
            className={`flex items-center gap-2 px-4 py-2.5 rounded-2xl text-xs sm:text-sm font-semibold transition-all shrink-0 cursor-pointer ${
              activeSubTab === 'guidance'
                ? 'bg-[#FF7A00] text-white shadow-md shadow-orange-500/20'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <Target className="w-4 h-4" />
            <span>Personalized Job Match</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveSubTab('resume')}
            className={`flex items-center gap-2 px-4 py-2.5 rounded-2xl text-xs sm:text-sm font-semibold transition-all shrink-0 cursor-pointer ${
              activeSubTab === 'resume'
                ? 'bg-[#FF7A00] text-white shadow-md shadow-orange-500/20'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <FileText className="w-4 h-4" />
            <span>AI Resume Builder</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveSubTab('interview')}
            className={`flex items-center gap-2 px-4 py-2.5 rounded-2xl text-xs sm:text-sm font-semibold transition-all shrink-0 cursor-pointer ${
              activeSubTab === 'interview'
                ? 'bg-[#FF7A00] text-white shadow-md shadow-orange-500/20'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <Mic className="w-4 h-4" />
            <span>AI Interview Coach</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveSubTab('learning')}
            className={`flex items-center gap-2 px-4 py-2.5 rounded-2xl text-xs sm:text-sm font-semibold transition-all shrink-0 cursor-pointer ${
              activeSubTab === 'learning'
                ? 'bg-[#FF7A00] text-white shadow-md shadow-orange-500/20'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <BookOpen className="w-4 h-4" />
            <span>Skill Learning Plan</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveSubTab('roadmap')}
            className={`flex items-center gap-2 px-4 py-2.5 rounded-2xl text-xs sm:text-sm font-semibold transition-all shrink-0 cursor-pointer ${
              activeSubTab === 'roadmap'
                ? 'bg-[#FF7A00] text-white shadow-md shadow-orange-500/20'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <Compass className="w-4 h-4" />
            <span>Career Roadmap</span>
          </button>
        </div>
      </div>

      {/* SUB-TAB 1: AI CAREER MENTOR CHAT & VOICE */}
      {activeSubTab === 'chat' && (
        <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200/80 dark:border-slate-800 shadow-sm flex flex-col h-[calc(100dvh-230px)] min-h-[520px] max-h-[780px] overflow-hidden relative">
          {/* Top Chat Bar: Mentor Identity, Multilingual Selector, History & Reset */}
          <div className="px-3.5 sm:px-4 py-3 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between bg-slate-50/70 dark:bg-slate-800/40 gap-2.5">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-gradient-to-tr from-[#FF7A00] to-amber-500 text-white flex items-center justify-center shadow-xs shrink-0">
                <Bot className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <span className="truncate">AI Career Mentor</span>
                  <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                  Personalized to your profile • English &amp; Indian Languages
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5 sm:gap-2">
              {/* Language Selector */}
              <div className="flex items-center gap-1 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-2 py-1">
                <Globe className="w-3.5 h-3.5 text-[#FF7A00] shrink-0" />
                <select
                  aria-label="Mentor Language"
                  value={chatLanguage}
                  onChange={(e) => {
                    const nextLang = e.target.value as MentorLanguage;
                    setChatLanguage(nextLang);
                    if (messages.length <= 1) {
                      setMessages([
                        {
                          id: `msg-${Date.now()}`,
                          sender: 'assistant',
                          text: getWelcomeText(nextLang, user.name),
                          time: 'Just now',
                          language: nextLang,
                        },
                      ]);
                    }
                  }}
                  className="text-xs font-bold bg-transparent text-slate-800 dark:text-white outline-none cursor-pointer pr-1"
                >
                  {SUPPORTED_LANGUAGES.map((l) => (
                    <option key={l.id} value={l.id} className="text-slate-900">
                      {l.native}
                    </option>
                  ))}
                </select>
              </div>

              {/* New Chat Quick Button */}
              <button
                type="button"
                onClick={handleStartNewChat}
                className="px-2.5 py-1.5 rounded-xl bg-orange-50 hover:bg-orange-100 dark:bg-slate-800 text-[#FF7A00] text-xs font-bold flex items-center gap-1 transition-colors cursor-pointer"
                title="Start New Conversation"
              >
                <PlusCircle className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">New</span>
              </button>

              {/* Chat History Drawer Toggle */}
              <button
                type="button"
                onClick={() => setShowHistoryDrawer((prev) => !prev)}
                className="p-2 rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-slate-800 transition-colors cursor-pointer relative"
                title="Saved Conversations"
              >
                <History className="w-4 h-4" />
                {sessions.length > 0 && (
                  <span className="absolute top-1 right-1 w-2 h-2 rounded-full bg-[#FF7A00]" />
                )}
              </button>

              {/* Clear Chat / History */}
              <button
                type="button"
                onClick={() => setShowClearConfirm(true)}
                className="p-2 rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                title="Clear Chat"
              >
                <RotateCcw className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Focus Mode Bar + Contextual Controls (Difficulty / Job Fit Selector) */}
          <div className="px-3.5 sm:px-4 py-2 bg-white dark:bg-slate-900 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2 overflow-x-auto scrollbar-none">
            <div className="flex items-center gap-1.5 shrink-0">
              {FOCUS_MODES.map((mode) => {
                const ModeIcon = mode.icon;
                const active = chatFocusMode === mode.id;
                return (
                  <button
                    key={mode.id}
                    type="button"
                    onClick={() => setChatFocusMode(mode.id)}
                    className={`px-3 py-1.5 rounded-xl text-[11px] font-bold flex items-center gap-1.5 shrink-0 transition-all cursor-pointer ${
                      active
                        ? 'bg-[#FF7A00] text-white shadow-2xs'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-orange-50 hover:text-[#FF7A00]'
                    }`}
                  >
                    <ModeIcon className="w-3.5 h-3.5" />
                    <span>{mode.label}</span>
                  </button>
                );
              })}
            </div>

            {/* Difficulty selector when in Mock Interview mode */}
            {chatFocusMode === 'interview' && (
              <div className="flex items-center gap-1 bg-slate-100 dark:bg-slate-800 p-0.5 rounded-xl shrink-0">
                {DIFFICULTY_OPTIONS.map((lvl) => (
                  <button
                    key={lvl}
                    type="button"
                    onClick={() => setInterviewDifficulty(lvl)}
                    className={`px-2 py-1 rounded-lg text-[10px] font-bold transition-colors cursor-pointer ${
                      interviewDifficulty === lvl
                        ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900'
                    }`}
                  >
                    {lvl}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Resume & Verified Opening Context Strip (shown in Resume mode or when resume/job attached) */}
          {(chatFocusMode === 'resume' || attachedResumeFileName || selectedOpportunityId) && (
            <div className="px-3.5 sm:px-4 py-2 bg-sky-50/60 dark:bg-slate-800/50 border-b border-sky-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="inline-flex items-center gap-1.5 font-bold text-slate-700 dark:text-slate-200">
                  <FileCheck className="w-3.5 h-3.5 text-[#0284C7]" />
                  {activeResumeLabel ? (
                    <span>Resume ready: {activeResumeLabel}</span>
                  ) : (
                    <span>No resume linked yet — attach a PDF below</span>
                  )}
                </span>
                {attachedResumeFileName && (
                  <button
                    type="button"
                    onClick={() => {
                      setAttachedResumeText('');
                      setAttachedResumeFileName('');
                      setChatResumeNotice(null);
                    }}
                    className="text-slate-500 hover:text-red-500 font-bold cursor-pointer"
                    title="Detach session PDF"
                  >
                    (Detach)
                  </button>
                )}
              </div>

              {jobs.length > 0 && (
                <div className="flex items-center gap-1.5">
                  <span className="font-bold text-slate-600 dark:text-slate-300 shrink-0">Check fit for:</span>
                  <select
                    value={selectedOpportunityId}
                    onChange={(e) => setSelectedOpportunityId(e.target.value)}
                    className="text-[11px] font-semibold bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-2 py-1 text-slate-800 dark:text-white max-w-[210px] outline-none focus:border-[#FF7A00] cursor-pointer"
                  >
                    <option value="">Any role (General review)</option>
                    {jobs.slice(0, 25).map((j) => (
                      <option key={j.id} value={j.id}>
                        {j.title} — {j.company}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          )}

          {/* Quick Suggested Prompts */}
          <div className="px-3.5 sm:px-4 py-2 bg-orange-50/50 dark:bg-slate-800/20 border-b border-orange-100/50 dark:border-slate-800 flex items-center gap-2 overflow-x-auto scrollbar-none">
            <span className="text-[11px] font-bold text-[#FF7A00] uppercase tracking-wider shrink-0 flex items-center gap-1">
              <Sparkles className="w-3 h-3" /> Try Asking:
            </span>
            {currentPrompts.map((prompt, i) => (
              <button
                key={i}
                type="button"
                disabled={isLoading}
                onClick={() => handleSendMessage(prompt)}
                className="px-3 py-1 rounded-full bg-white dark:bg-slate-800 border border-orange-200 dark:border-slate-700 text-[11px] text-slate-700 dark:text-slate-300 hover:border-[#FF7A00] hover:text-[#FF7A00] transition-colors shrink-0 cursor-pointer disabled:opacity-50"
              >
                {prompt}
              </button>
            ))}
          </div>

          {/* Chat History Slide-Over Drawer (Responsive mobile & desktop) */}
          {showHistoryDrawer && (
            <>
              <div
                onClick={() => setShowHistoryDrawer(false)}
                className="absolute inset-0 bg-slate-900/30 z-10"
              />
              <div className="absolute top-0 right-0 bottom-0 w-full sm:w-80 bg-white dark:bg-slate-800 border-l border-slate-200 dark:border-slate-700 z-20 shadow-2xl flex flex-col p-4">
                <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-700 gap-2">
                  <div className="flex items-center gap-1.5 font-bold text-sm text-slate-800 dark:text-white min-w-0">
                    <History className="w-4 h-4 text-[#FF7A00] shrink-0" />
                    <span className="truncate">Your Chats ({sessions.length})</span>
                    {isSyncingHistory && <Loader2 className="w-3.5 h-3.5 animate-spin text-[#FF7A00]" />}
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={handleStartNewChat}
                      className="px-2.5 py-1 rounded-lg bg-[#FF7A00] hover:bg-[#E06900] text-white text-xs font-bold flex items-center gap-1 cursor-pointer transition-colors"
                    >
                      <PlusCircle className="w-3.5 h-3.5" />
                      <span>New</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowHistoryDrawer(false)}
                      className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer"
                      aria-label="Close history drawer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                <div className="flex-1 overflow-y-auto py-3 space-y-2">
                  {sessions.length === 0 ? (
                    <div className="text-center py-8 text-xs text-slate-400">
                      No saved chats yet. Your conversations are stored privately under your account.
                    </div>
                  ) : (
                    sessions.map((s) => (
                      <div
                        key={s.id}
                        onClick={() => handleLoadSession(s)}
                        className={`p-3 rounded-2xl border text-left transition-all cursor-pointer flex items-start justify-between gap-2 ${
                          s.id === currentSessionId
                            ? 'border-[#FF7A00] bg-orange-50/60 dark:bg-slate-700/60'
                            : 'border-slate-100 dark:border-slate-700/60 hover:bg-slate-50 dark:hover:bg-slate-700/30'
                        }`}
                      >
                        <div className="space-y-1 min-w-0 flex-1">
                          <div className="text-xs font-bold text-slate-800 dark:text-slate-100 truncate">
                            {s.title}
                          </div>
                          <div className="text-[10px] text-slate-400 flex items-center gap-1.5 flex-wrap">
                            <span>
                              {new Date(s.updatedAt).toLocaleDateString([], { month: 'short', day: 'numeric' })}
                            </span>
                            <span>•</span>
                            <span className="font-semibold">{s.language || 'English'}</span>
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={(e) => handleDeleteSession(s.id, e)}
                          className="text-slate-400 hover:text-red-500 p-1.5 rounded-lg transition-colors cursor-pointer shrink-0"
                          title="Delete Chat"
                          aria-label="Delete Chat"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))
                  )}
                </div>

                {sessions.length > 0 && (
                  <div className="pt-3 border-t border-slate-100 dark:border-slate-700">
                    <button
                      type="button"
                      onClick={() => setShowClearConfirm(true)}
                      className="w-full py-2 rounded-xl border border-red-200 dark:border-red-900/50 text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Clear All Saved History</span>
                    </button>
                  </div>
                )}
              </div>
            </>
          )}

          {/* Clear Chat / History Confirmation Modal */}
          {showClearConfirm && (
            <div className="absolute inset-0 bg-slate-900/40 backdrop-blur-2xs z-30 flex items-center justify-center p-4">
              <div className="bg-white dark:bg-slate-800 p-5 rounded-3xl border border-slate-200 dark:border-slate-700 shadow-2xl max-w-sm w-full space-y-3">
                <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                  Reset Conversation or History?
                </h4>
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  You can start a fresh conversation while keeping saved chats, or permanently delete all saved AI Mentor chat history for your account.
                </p>
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setShowClearConfirm(false)}
                    className="px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={handleConfirmClearChat}
                    className="px-3.5 py-2 rounded-xl bg-slate-900 dark:bg-slate-700 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer transition-colors"
                  >
                    Clear Active Chat
                  </button>
                  {sessions.length > 0 && (
                    <button
                      type="button"
                      onClick={handleDeleteAllHistory}
                      className="px-3.5 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-bold cursor-pointer transition-colors"
                    >
                      Delete All History
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Messages Scroll Area */}
          <div className="flex-1 overflow-y-auto p-3.5 sm:p-6 space-y-5">
            {messages.map((msg, msgIdx) => {
              const isUser = msg.sender === 'user';
              const isSpeaking = speakingMessageId === msg.id;
              const isLatestMessage = msgIdx === messages.length - 1;

              return (
                <div
                  key={msg.id}
                  className={`flex items-start gap-2.5 sm:gap-3 ${isUser ? 'flex-row-reverse' : 'flex-row'}`}
                >
                  {/* Avatar */}
                  <div
                    className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 shadow-2xs ${
                      isUser
                        ? 'bg-slate-800 text-white font-bold text-xs'
                        : 'bg-gradient-to-tr from-[#FF7A00] to-amber-500 text-white shadow-xs'
                    }`}
                  >
                    {isUser ? (user.name || 'U').charAt(0) : <Bot className="w-4 h-4" />}
                  </div>

                  {/* Message Bubble */}
                  <div
                    className={`max-w-[88%] sm:max-w-[80%] rounded-3xl p-3.5 sm:p-5 shadow-2xs ${
                      isUser
                        ? 'bg-[#FF7A00] text-white rounded-tr-none'
                        : msg.isError
                        ? 'bg-red-50 dark:bg-red-950/30 text-red-900 dark:text-red-200 rounded-tl-none border border-red-200 dark:border-red-800'
                        : 'bg-slate-50 dark:bg-slate-800/90 text-slate-800 dark:text-slate-100 rounded-tl-none border border-slate-200/70 dark:border-slate-700/70'
                    }`}
                  >
                    {isUser && msg.attachmentName && (
                      <div className="mb-2 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/20 text-[11px] font-semibold">
                        <FileText className="w-3 h-3" />
                        <span className="truncate max-w-[200px]">{msg.attachmentName}</span>
                      </div>
                    )}

                    {/* Message Content */}
                    {isUser ? (
                      <p className="text-xs sm:text-sm whitespace-pre-line leading-relaxed">{msg.text}</p>
                    ) : msg.isError ? (
                      <div className="flex items-start gap-2 text-xs sm:text-sm">
                        <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                        <span>{msg.text}</span>
                      </div>
                    ) : (
                      renderMessageContent(msg.text, msg.id)
                    )}

                    {/* Structured Verified Opportunities Cards (strictly from real connected feeds) */}
                    {!isUser && msg.opportunities && msg.opportunities.length > 0 && (
                      <div className="mt-3.5 pt-3 border-t border-slate-200/70 dark:border-slate-700/70 space-y-2">
                        <span className="text-[11px] font-bold text-[#FF7A00] flex items-center gap-1.5">
                          <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
                          <span>Verified Opportunities ({msg.opportunities.length})</span>
                        </span>
                        <div className="space-y-2">
                          {msg.opportunities.map((opp) => (
                            <div
                              key={opp.id}
                              className="p-3 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs space-y-1.5"
                            >
                              <div className="flex items-start justify-between gap-2">
                                <div className="min-w-0">
                                  <div className="font-bold text-slate-900 dark:text-white leading-snug">
                                    {opp.title}
                                  </div>
                                  <div className="text-[11px] text-slate-600 dark:text-slate-300 font-semibold">
                                    {opp.company} • {opp.location}
                                  </div>
                                </div>
                                <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-md bg-orange-50 dark:bg-orange-950/50 text-[#FF7A00] shrink-0">
                                  {opp.type || 'Internship'}
                                </span>
                              </div>
                              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400">
                                {opp.stipend && (
                                  <span>
                                    <strong className="text-slate-700 dark:text-slate-200">Stipend:</strong> {opp.stipend}
                                  </span>
                                )}
                                {opp.eligibility && (
                                  <span>
                                    <strong className="text-slate-700 dark:text-slate-200">Eligibility:</strong> {opp.eligibility}
                                  </span>
                                )}
                              </div>
                              <div className="flex items-center justify-between pt-1 gap-2">
                                <span className="text-[10px] text-slate-400">Source: {opp.source || 'Verified Feed'}</span>
                                <div className="flex items-center gap-1.5">
                                  {isSafeHttpUrl(opp.applyUrl) && (
                                    <a
                                      href={opp.applyUrl}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="px-2.5 py-1 rounded-lg bg-[#FF7A00] hover:bg-[#E06900] text-white font-bold text-[10px] inline-flex items-center gap-1"
                                    >
                                      <span>Apply</span>
                                      <ExternalLink className="w-2.5 h-2.5" />
                                    </a>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const matchingJob = jobs.find((j) => j.id === opp.id);
                                      if (matchingJob) setSelectedJobForDetail(matchingJob);
                                      setActiveTab('opportunities');
                                    }}
                                    className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-bold text-[10px] cursor-pointer"
                                  >
                                    Open Portal
                                  </button>
                                </div>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Real YuvaMitraa Recommended Course Cards */}
                    {!isUser && msg.recommendedCourses && msg.recommendedCourses.length > 0 && (
                      <div className="mt-3.5 pt-3 border-t border-slate-200/70 dark:border-slate-700/70 space-y-2">
                        <span className="text-[11px] font-bold text-[#0284C7] flex items-center gap-1.5">
                          <BookOpen className="w-3.5 h-3.5" />
                          <span>Recommended YuvaMitraa Courses</span>
                        </span>
                        <div className="grid grid-cols-1 gap-1.5">
                          {msg.recommendedCourses.map((rc) => (
                            <button
                              key={rc.id}
                              type="button"
                              onClick={() => {
                                const realCourse = courses.find((c) => c.id === rc.id);
                                if (realCourse) {
                                  setSelectedCourseForPlayer(realCourse);
                                  setActiveTab('course-player');
                                } else {
                                  setActiveTab('learn');
                                }
                              }}
                              className="w-full text-left p-2.5 rounded-xl bg-white dark:bg-slate-900 hover:bg-sky-50/70 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-between gap-2 transition-colors cursor-pointer"
                            >
                              <div className="min-w-0">
                                <div className="text-xs font-bold text-slate-900 dark:text-white truncate">
                                  {rc.title}
                                </div>
                                <div className="text-[10px] text-slate-500">
                                  {[rc.category, rc.level, rc.durationHours ? `${rc.durationHours}h` : '']
                                    .filter(Boolean)
                                    .join(' • ')}
                                </div>
                              </div>
                              <span className="px-2.5 py-1 rounded-lg bg-sky-50 dark:bg-sky-950/60 text-[#0284C7] font-bold text-[10px] shrink-0">
                                Start →
                              </span>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Dynamic Context-Aware Follow-up Suggestions */}
                    {!isUser && !msg.isError && msg.suggestedQuestions && msg.suggestedQuestions.length > 0 && (
                      <div className="mt-3 pt-3 border-t border-slate-200/60 dark:border-slate-700/60 space-y-1.5">
                        <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                          Continue This Conversation:
                        </span>
                        <div className="flex flex-wrap gap-1.5">
                          {msg.suggestedQuestions.map((q, qIdx) => (
                            <button
                              key={qIdx}
                              type="button"
                              disabled={isLoading}
                              onClick={() => handleSendMessage(q)}
                              className="px-2.5 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:border-[#FF7A00] hover:text-[#FF7A00] text-slate-700 dark:text-slate-300 text-[11px] font-semibold transition-colors cursor-pointer text-left disabled:opacity-50"
                            >
                              {q}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Bottom Metadata & Action Bar */}
                    <div
                      className={`flex items-center justify-between mt-3 pt-2 text-[10px] border-t ${
                        isUser
                          ? 'border-orange-400/40 text-orange-100'
                          : 'border-slate-200/50 dark:border-slate-700/50 text-slate-400'
                      }`}
                    >
                      <span>{msg.time}</span>

                      {!isUser && (
                        <div className="flex items-center gap-1.5">
                          {!msg.isError && (
                            <>
                              <button
                                type="button"
                                onClick={() => handleSpeakText(msg.text, msg.id)}
                                className={`p-1.5 rounded-lg transition-colors cursor-pointer flex items-center gap-1 ${
                                  isSpeaking
                                    ? 'bg-orange-100 text-[#FF7A00] font-bold'
                                    : 'hover:bg-slate-200/60 dark:hover:bg-slate-700 text-slate-500'
                                }`}
                                title="Listen to voice response"
                              >
                                {isSpeaking ? (
                                  <>
                                    <VolumeX className="w-3.5 h-3.5 text-[#FF7A00]" />
                                    <span className="text-[10px]">Stop</span>
                                  </>
                                ) : (
                                  <>
                                    <Volume2 className="w-3.5 h-3.5" />
                                    <span className="text-[10px]">Listen</span>
                                  </>
                                )}
                              </button>

                              <button
                                type="button"
                                onClick={() => handleCopyMessage(msg.text, msg.id)}
                                className="p-1.5 rounded-lg hover:bg-slate-200/60 dark:hover:bg-slate-700 text-slate-500 transition-colors cursor-pointer flex items-center gap-1"
                                title="Copy response"
                              >
                                {copiedId === msg.id ? (
                                  <>
                                    <Check className="w-3.5 h-3.5 text-emerald-500" />
                                    <span className="text-[10px] text-emerald-500 font-bold">Copied</span>
                                  </>
                                ) : (
                                  <>
                                    <Copy className="w-3.5 h-3.5" />
                                    <span className="text-[10px]">Copy</span>
                                  </>
                                )}
                              </button>
                            </>
                          )}

                          {isLatestMessage && messages.some((m) => m.sender === 'user') && (
                            <button
                              type="button"
                              onClick={handleRegenerate}
                              disabled={isLoading}
                              className="p-1.5 rounded-lg hover:bg-slate-200/60 dark:hover:bg-slate-700 text-slate-500 transition-colors cursor-pointer flex items-center gap-1 disabled:opacity-40"
                              title="Regenerate this response"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                              <span className="text-[10px]">Retry</span>
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}

            {/* Typing Indicator */}
            {isLoading && (
              <div className="flex items-start gap-3">
                <div className="w-8 h-8 rounded-xl bg-gradient-to-tr from-[#FF7A00] to-amber-500 text-white flex items-center justify-center shrink-0 shadow-xs">
                  <Bot className="w-4 h-4" />
                </div>
                <div className="bg-slate-100 dark:bg-slate-800 rounded-3xl rounded-tl-none p-4 border border-slate-200/60 dark:border-slate-700 flex items-center gap-2.5">
                  <Loader2 className="w-4 h-4 animate-spin text-[#FF7A00]" />
                  <span className="text-xs text-slate-600 dark:text-slate-300 font-semibold">
                    {chatLanguage === 'Kannada'
                      ? 'ಯುವಮಿತ್ರ AI ಮೆಂಟರ್ ನಿಮ್ಮ ಪ್ರೊಫೈಲ್ ಆಧರಿಸಿ ಉತ್ತರ ಸಿದ್ಧಪಡಿಸುತ್ತಿದೆ...'
                      : chatLanguage === 'Hindi'
                      ? 'YuvaMitraa AI Mentor आपकी प्रोफ़ाइल के आधार पर जवाब तैयार कर रहा है...'
                      : 'YuvaMitraa AI Career Mentor is analyzing your profile and crafting guidance...'}
                  </span>
                </div>
              </div>
            )}

            <div ref={messagesEndRef} />
          </div>

          {/* Inline Resume Upload Status Notice */}
          {chatResumeNotice && (
            <div className="px-4 py-1.5 bg-emerald-50 dark:bg-emerald-950/30 border-t border-emerald-200/70 dark:border-emerald-900 flex items-center justify-between text-[11px] text-emerald-800 dark:text-emerald-300">
              <span className="font-semibold truncate">{chatResumeNotice}</span>
              <button
                type="button"
                onClick={() => setChatResumeNotice(null)}
                className="font-bold hover:underline cursor-pointer shrink-0 ml-2"
              >
                Dismiss
              </button>
            </div>
          )}

          {/* Chat Input Bar */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleSendMessage();
            }}
            className="p-2.5 sm:p-4 border-t border-slate-100 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center gap-2"
          >
            {/* Attach PDF Resume directly in Chat */}
            <input
              ref={chatResumeInputRef}
              type="file"
              accept="application/pdf,.pdf"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) void handleChatResumeUpload(file);
              }}
            />
            <button
              type="button"
              onClick={() => chatResumeInputRef.current?.click()}
              disabled={isUploadingChatResume || isLoading}
              className={`p-2.5 sm:p-3 rounded-2xl border transition-all cursor-pointer shrink-0 disabled:opacity-50 ${
                attachedResumeFileName
                  ? 'bg-sky-50 border-sky-300 text-[#0284C7]'
                  : 'border-slate-200 dark:border-slate-700 text-slate-500 hover:text-slate-800 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
              title="Attach PDF Resume for analysis or job-fit check"
            >
              {isUploadingChatResume ? (
                <Loader2 className="w-4 h-4 animate-spin text-[#FF7A00]" />
              ) : (
                <Paperclip className="w-4 h-4" />
              )}
            </button>

            {/* Mic Button */}
            <button
              type="button"
              onClick={toggleListening}
              disabled={isTranscribing}
              className={`p-2.5 sm:p-3 rounded-2xl border transition-all cursor-pointer flex items-center gap-1 shrink-0 disabled:opacity-50 ${
                isListening
                  ? 'bg-red-500 text-white border-red-500 animate-pulse ring-4 ring-red-100'
                  : 'border-slate-200 dark:border-slate-700 text-slate-500 hover:text-slate-800 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
              title={isTranscribing ? 'Transcribing...' : isListening ? 'Listening...' : 'Voice input'}
            >
              {isTranscribing ? (
                <Loader2 className="w-4 h-4 animate-spin text-[#FF7A00]" />
              ) : (
                <Mic className="w-4 h-4" />
              )}
            </button>

            {/* Input field (16px on mobile to prevent iOS Safari zoom) */}
            <input
              type="text"
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              placeholder={
                chatFocusMode === 'interview'
                  ? `Type your interview answer (${interviewDifficulty} level) or ask to start...`
                  : chatFocusMode === 'resume'
                  ? 'Ask about your resume skills, ATS tips, or job suitability...'
                  : chatFocusMode === 'communication'
                  ? 'Paste sentences to fix grammar, or ask for an email / self-intro...'
                  : chatLanguage === 'Kannada'
                  ? 'ಕನ್ನಡ ಅಥವಾ ಇಂಗ್ಲಿಷ್‌ನಲ್ಲಿ ನಿಮ್ಮ ಕರಿಯರ್ ಪ್ರಶ್ನೆ ಕೇಳಿ...'
                  : chatLanguage === 'Hindi'
                  ? 'हिन्दी या अंग्रेज़ी में अपना करियर सवाल पूछें...'
                  : 'Ask your AI Career Mentor anything about internships, skills, resume, or interviews...'
              }
              className="flex-1 text-base sm:text-sm px-3.5 sm:px-4 py-2.5 sm:py-3 rounded-2xl bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-white placeholder:text-slate-400 border border-transparent focus:border-[#FF7A00] outline-none transition-all min-w-0"
            />

            {/* Send Button */}
            <button
              type="submit"
              disabled={!inputText.trim() || isLoading}
              className="px-3.5 sm:px-5 py-2.5 sm:py-3 rounded-2xl bg-[#FF7A00] hover:bg-[#E06900] disabled:opacity-40 text-white font-bold text-xs sm:text-sm flex items-center gap-1.5 transition-all shadow-md shadow-orange-500/20 cursor-pointer shrink-0"
            >
              <Send className="w-4 h-4" />
              <span className="hidden sm:inline">Send</span>
            </button>
          </form>
        </div>
      )}

      {/* SUB-TAB 2: PERSONALIZED CAREER GUIDANCE & JOB MATCH */}
      {activeSubTab === 'guidance' && (
        <div className="space-y-6">
          <div className="bg-white dark:bg-slate-900 p-6 rounded-3xl border border-slate-200/80 dark:border-slate-800 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-6">
            <div className="space-y-2">
              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 text-xs font-bold">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                <span>Verified Profile Evaluated</span>
              </div>
              <h2 className="text-xl font-bold text-slate-900 dark:text-white">
                Personalized Career Guidance &amp; Match Engine
              </h2>
              <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 max-w-2xl">
                Comparing your education at <strong>{user.college || user.institution || 'your institution'}</strong>, branch <strong>{user.branch || user.course || user.education || 'your field'}</strong>, and verified skills against live corporate and government openings. Zero fake jobs.
              </p>
            </div>

            <button
              type="button"
              onClick={loadRecommendations}
              disabled={isLoadingRecs}
              className="px-4 py-2.5 rounded-2xl bg-[#FF7A00] hover:bg-[#E06900] text-white font-bold text-xs shadow-md shadow-orange-500/20 flex items-center gap-2 cursor-pointer transition-all self-start md:self-auto disabled:opacity-50"
            >
              <RotateCcw className={`w-3.5 h-3.5 ${isLoadingRecs ? 'animate-spin' : ''}`} />
              <span>{isLoadingRecs ? 'Analyzing...' : 'Re-run Match Engine'}</span>
            </button>
          </div>

          {/* Student Profile Strength Snapshot */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white dark:bg-slate-900 p-5 rounded-3xl border border-slate-200/80 dark:border-slate-800 shadow-2xs">
              <span className="text-[11px] font-semibold text-slate-400 uppercase">Degree &amp; College</span>
              <div className="text-sm font-bold text-slate-900 dark:text-white mt-1 truncate">
                {user.branch || user.course || user.education || 'Not specified'}
              </div>
              <span className="text-[11px] text-slate-500 truncate block mt-0.5">
                {user.college || user.institution || 'Add institution in profile'}
              </span>
            </div>

            <div className="bg-white dark:bg-slate-900 p-5 rounded-3xl border border-slate-200/80 dark:border-slate-800 shadow-2xs">
              <span className="text-[11px] font-semibold text-slate-400 uppercase">Academic Standing</span>
              <div className="text-sm font-bold text-emerald-600 dark:text-emerald-400 mt-1">
                {user.cgpa ? `CGPA: ${user.cgpa} / 10.0` : 'CGPA: Not added'}
              </div>
              <span className="text-[11px] text-slate-500 mt-0.5 block">
                {user.graduationYear ? `Class of ${user.graduationYear}` : 'Graduation year not set'}
              </span>
            </div>

            <div className="bg-white dark:bg-slate-900 p-5 rounded-3xl border border-slate-200/80 dark:border-slate-800 shadow-2xs">
              <span className="text-[11px] font-semibold text-slate-400 uppercase">Verified Skills</span>
              <div className="text-sm font-bold text-slate-900 dark:text-white mt-1">
                {user.skills?.length || 0} Technical Skills
              </div>
              <span className="text-[11px] text-[#FF7A00] font-semibold mt-0.5 block truncate">
                {(user.skills || []).slice(0, 3).join(', ') || 'Add skills in profile'}
              </span>
            </div>

            <div className="bg-white dark:bg-slate-900 p-5 rounded-3xl border border-slate-200/80 dark:border-slate-800 shadow-2xs">
              <span className="text-[11px] font-semibold text-slate-400 uppercase">Market Match Status</span>
              <div className="text-sm font-bold text-slate-900 dark:text-white mt-1 flex items-center gap-1.5">
                <span className={`w-2 h-2 rounded-full ${(user.skills?.length || 0) >= 3 ? 'bg-emerald-500' : 'bg-amber-500'}`} />
                <span>{(user.skills?.length || 0) >= 3 ? 'Placement Ready' : 'Profile Incomplete'}</span>
              </div>
              <span className="text-[11px] text-slate-500 mt-0.5 block">
                {(user.skills?.length || 0) >= 3 ? 'Matched against verified drives' : 'Add skills to unlock AI matching'}
              </span>
            </div>
          </div>

          {/* Matched Genuine Opportunities List */}
          <div className="bg-white dark:bg-slate-900 p-6 rounded-3xl border border-slate-200/80 dark:border-slate-800 shadow-xs space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <Briefcase className="w-4 h-4 text-[#FF7A00]" />
                  <span>Ranked Genuine Opportunities for You</span>
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Extracted strictly from verified corporate portals and government feeds.
                </p>
              </div>
            </div>

            {recsError && (
              <div className="p-3.5 rounded-2xl bg-red-50 border border-red-200 text-red-800 text-xs flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
                  <span>{recsError}</span>
                </div>
                <button
                  type="button"
                  onClick={loadRecommendations}
                  className="px-3 py-1 rounded-lg bg-red-600 text-white font-bold text-[11px] hover:bg-red-700 cursor-pointer shrink-0"
                >
                  Retry
                </button>
              </div>
            )}

            {isLoadingRecs ? (
              <div className="py-12 flex flex-col items-center justify-center gap-3 text-slate-400">
                <Loader2 className="w-8 h-8 animate-spin text-[#FF7A00]" />
                <p className="text-xs font-semibold">AI Matchmaker evaluating genuine opportunities...</p>
              </div>
            ) : recommendations.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-500">
                No live verified recommendations loaded yet. Click &quot;Re-run Match Engine&quot; above or refresh the Opportunities tab.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {recommendations.map((opp, idx) => (
                  <div
                    key={opp.id || idx}
                    className="p-5 rounded-3xl border border-slate-200 dark:border-slate-800 hover:border-[#FF7A00]/50 transition-all bg-slate-50/50 dark:bg-slate-850 flex flex-col justify-between space-y-3"
                  >
                    <div className="space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <span className="text-[10px] font-mono font-bold uppercase px-2 py-0.5 rounded-md bg-white dark:bg-slate-700 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
                            {opp.type || 'Internship'}
                          </span>
                          <h4 className="text-sm font-bold text-slate-900 dark:text-white mt-1">
                            {opp.title}
                          </h4>
                          <p className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                            {opp.company} • {opp.location}
                          </p>
                        </div>
                        <div className="text-right">
                          <span className="text-base font-black text-emerald-600 dark:text-emerald-400">
                            {opp.matchScore}%
                          </span>
                          <span className="text-[9px] block text-slate-400 font-bold uppercase">Match</span>
                        </div>
                      </div>

                      <div className="p-2.5 rounded-2xl bg-white dark:bg-slate-800 border border-slate-200/70 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 space-y-1">
                        <div className="text-[11px] font-bold text-slate-700 dark:text-slate-200">
                          Why you match:
                        </div>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          {opp.matchReason || 'Strong skill overlap with your technical background and coursework.'}
                        </p>
                      </div>

                      <div className="flex items-center gap-2 text-xs font-bold text-slate-700 dark:text-slate-200">
                        <span>Stipend / Salary:</span>
                        <span className="text-[#FF7A00]">{opp.stipend || 'As per company policy'}</span>
                      </div>
                    </div>

                    <div className="pt-2 flex items-center justify-between border-t border-slate-200/60 dark:border-slate-700/60">
                      <span className="text-[10px] text-slate-400">
                        Source: {opp.source || 'YuvaMitraa Verified'}
                      </span>
                      <button
                        type="button"
                        onClick={() => setActiveTab('opportunities')}
                        className="px-3.5 py-1.5 rounded-xl bg-[#FF7A00] hover:bg-[#E06900] text-white text-xs font-bold flex items-center gap-1 transition-all cursor-pointer shadow-xs"
                      >
                        <span>View on Platform</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* SUB-TAB 3: AI RESUME BUILDER */}
      {activeSubTab === 'resume' && <ResumeBuilder />}

      {/* SUB-TAB 4: AI MOCK INTERVIEW */}
      {activeSubTab === 'interview' && <MockInterview />}

      {/* SUB-TAB 5: SKILL DEVELOPMENT & LEARNING PLANS */}
      {activeSubTab === 'learning' && (
        <div className="space-y-6">
          <div className="bg-white dark:bg-slate-900 p-6 rounded-3xl border border-slate-200/80 dark:border-slate-800 shadow-xs space-y-4">
            <div>
              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-orange-50 dark:bg-orange-950/40 text-[#FF7A00] text-xs font-bold mb-1.5">
                <BookOpen className="w-3.5 h-3.5" />
                <span>AI Skill Accelerator</span>
              </div>
              <h2 className="text-xl font-bold text-slate-900 dark:text-white">
                Personalized 4-Week Skill Development Plan
              </h2>
              <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
                Generate an actionable weekly curriculum linked to real YuvaMitraa courses, practical projects, and trackable weekly milestones.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 pt-2">
              <div className="sm:col-span-7">
                <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-1">
                  Target Skill or Career Role:
                </label>
                <input
                  type="text"
                  value={learningPlanTarget}
                  onChange={(e) => setLearningPlanTarget(e.target.value)}
                  placeholder="e.g. Full Stack Developer, Data Analyst, AI Engineer..."
                  className="w-full px-4 py-2.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl outline-none focus:border-[#FF7A00] font-semibold text-slate-800 dark:text-white"
                />
              </div>

              <div className="sm:col-span-3">
                <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-1">
                  Weekly Commitment:
                </label>
                <select
                  value={learningHours}
                  onChange={(e) => setLearningHours(Number(e.target.value))}
                  className="w-full px-3 py-2.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl outline-none focus:border-[#FF7A00] font-semibold text-slate-800 dark:text-white"
                >
                  <option value={5}>5 Hours / Week</option>
                  <option value={10}>10 Hours / Week</option>
                  <option value={15}>15 Hours / Week</option>
                  <option value={20}>20 Hours / Week</option>
                </select>
              </div>

              <div className="sm:col-span-2 flex items-end">
                <button
                  type="button"
                  onClick={handleGenerateLearningPlan}
                  disabled={isLoadingPlan}
                  className="w-full py-2.5 rounded-xl bg-[#FF7A00] hover:bg-[#E06900] disabled:opacity-40 text-white font-bold text-xs flex items-center justify-center gap-1.5 transition-all shadow-md shadow-orange-500/20 cursor-pointer"
                >
                  {isLoadingPlan ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
                  <span>{isLoadingPlan ? 'Generating...' : 'Create Plan'}</span>
                </button>
              </div>
            </div>
          </div>

          {planError && (
            <div className="p-3.5 rounded-2xl bg-red-50 border border-red-200 text-red-800 text-xs flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
                <span>{planError}</span>
              </div>
              <button
                type="button"
                onClick={handleGenerateLearningPlan}
                className="px-3 py-1 rounded-lg bg-red-600 text-white font-bold text-[11px] hover:bg-red-700 cursor-pointer shrink-0"
              >
                Retry
              </button>
            </div>
          )}

          {learningPlan && (
            <div className="bg-white dark:bg-slate-900 p-6 rounded-3xl border border-slate-200/80 dark:border-slate-800 shadow-xs space-y-6 animate-in fade-in">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-4">
                <div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white">
                    {learningPlan.planTitle}
                  </h3>
                  <p className="text-xs text-slate-500">
                    Commitment: {learningPlan.weeklyCommitment} • Capstone: {learningPlan.capstoneProjectIdea}
                  </p>
                </div>
                <div className="px-3 py-1.5 rounded-xl bg-orange-50 dark:bg-orange-950/40 text-[#FF7A00] text-xs font-bold self-start sm:self-auto">
                  {learningPlan.successMetric}
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {learningPlan.weeks?.map((week: any, wIdx: number) => {
                  const taskKey = `${learningPlanTarget}-week-${wIdx}`;
                  const isChecked = completedTasks.includes(taskKey);

                  return (
                    <div
                      key={wIdx}
                      className={`p-5 rounded-3xl border transition-all ${
                        isChecked
                          ? 'bg-emerald-50/60 dark:bg-emerald-950/20 border-emerald-300 dark:border-emerald-800'
                          : 'bg-slate-50/60 dark:bg-slate-800/60 border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      <div className="flex items-center justify-between mb-2">
                        <span className="text-xs font-extrabold text-[#FF7A00]">
                          Week {week.weekNumber}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setCompletedTasks((prev) =>
                              prev.includes(taskKey) ? prev.filter((t) => t !== taskKey) : [...prev, taskKey]
                            );
                          }}
                          className={`text-xs font-bold px-2.5 py-1 rounded-lg cursor-pointer flex items-center gap-1 transition-colors ${
                            isChecked
                              ? 'bg-emerald-500 text-white'
                              : 'bg-white dark:bg-slate-700 border border-slate-200 dark:border-slate-600 text-slate-600 dark:text-slate-200'
                          }`}
                        >
                          <Check className="w-3 h-3" />
                          <span>{isChecked ? 'Completed' : 'Mark Done'}</span>
                        </button>
                      </div>

                      <h4 className="text-sm font-bold text-slate-900 dark:text-white mb-2">
                        {week.focusArea}
                      </h4>

                      <div className="space-y-1.5 text-xs text-slate-600 dark:text-slate-300 mb-3">
                        {week.learningObjectives?.map((obj: string, oIdx: number) => (
                          <div key={oIdx} className="flex items-start gap-1.5">
                            <span className="text-[#FF7A00] mt-0.5">•</span>
                            <span>{obj}</span>
                          </div>
                        ))}
                      </div>

                      <div className="pt-2 border-t border-slate-200/60 dark:border-slate-700/60 space-y-2 text-[11px]">
                        <div className="text-slate-500">
                          <strong className="text-slate-700 dark:text-slate-300">Hands-on Task:</strong> {week.handsOnTask}
                        </div>
                        {Array.isArray(week.recommendedYuvaCourses) && week.recommendedYuvaCourses.length > 0 && (
                          <div className="space-y-1">
                            <strong className="text-slate-700 dark:text-slate-300 block">YuvaMitraa Courses:</strong>
                            <div className="flex flex-wrap gap-1.5">
                              {week.recommendedYuvaCourses.map((courseTitle: string, cIdx: number) => {
                                const matchedCourse = courses.find(
                                  (c) => c.title.toLowerCase() === String(courseTitle).toLowerCase()
                                );
                                return matchedCourse ? (
                                  <button
                                    key={cIdx}
                                    type="button"
                                    onClick={() => {
                                      setSelectedCourseForPlayer(matchedCourse);
                                      setActiveTab('course-player');
                                    }}
                                    className="px-2 py-1 rounded-lg bg-sky-50 hover:bg-sky-100 text-[#0284C7] border border-sky-200 font-bold text-[10px] cursor-pointer"
                                  >
                                    {matchedCourse.title} →
                                  </button>
                                ) : (
                                  <span
                                    key={cIdx}
                                    className="px-2 py-1 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 font-semibold text-[10px]"
                                  >
                                    {courseTitle}
                                  </span>
                                );
                              })}
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* SUB-TAB 6: CAREER ROADMAP */}
      {activeSubTab === 'roadmap' && <CareerRoadmap />}
    </div>
  );
};
