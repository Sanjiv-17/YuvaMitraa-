import React, { useState, useEffect, useRef } from 'react';
import { 
  Mic, 
  MicOff, 
  Send, 
  Sparkles, 
  CheckCircle2, 
  Award, 
  Play, 
  RotateCcw, 
  Loader2, 
  Volume2,
  VolumeX,
  MessageSquare,
  Timer,
  Layers,
  ChevronRight,
  TrendingUp,
  Volume1,
  AlertCircle
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import {
  practiceMockInterview,
  generateInterviewQuestion,
  transcribeAudioApi,
  MentorDifficulty,
  MentorLanguage,
} from '../../services/api';

const INTERVIEW_STAGES = [
  { id: 'screening', label: 'Round 1: Screening & HR', desc: 'Background, cultural fit, strengths & career goals' },
  { id: 'technical', label: 'Round 2: Technical Depth', desc: 'Core domain questions, architecture & problem solving' },
  { id: 'behavioral', label: 'Round 3: STAR Behavioral', desc: 'Conflict resolution, leadership & deadline pressure' }
];

const DIFFICULTY_LEVELS: Array<{ id: MentorDifficulty; label: string; hint: string }> = [
  { id: 'Beginner', label: 'Beginner', hint: 'Core basics & fundamentals' },
  { id: 'Intermediate', label: 'Intermediate', hint: 'Practical scenarios & trade-offs' },
  { id: 'Advanced', label: 'Advanced', hint: 'Deep architecture & edge cases' },
];

const INTERVIEW_LANGUAGES: Array<{ id: MentorLanguage; label: string; speechCode: string }> = [
  { id: 'English', label: 'English', speechCode: 'en-IN' },
  { id: 'Kannada', label: 'ಕನ್ನಡ', speechCode: 'kn-IN' },
  { id: 'Hindi', label: 'हिन्दी', speechCode: 'hi-IN' },
  { id: 'Tamil', label: 'தமிழ்', speechCode: 'ta-IN' },
  { id: 'Telugu', label: 'తెలుగు', speechCode: 'te-IN' },
  { id: 'Marathi', label: 'मराठी', speechCode: 'mr-IN' },
];

export const MockInterview: React.FC = () => {
  const { user, updateUser, language } = useApp();

  const defaultRoles = [
    'Frontend React Developer',
    'Python & AI Trainee',
    'Digital Marketing Associate',
    'Financial Analyst & Tally',
    'Customer Success Specialist',
    'Government Aptitude & General Knowledge'
  ];
  const roleOptions = Array.from(
    new Set([...(user?.preferredRoles || []).filter(Boolean), ...defaultRoles])
  );

  const [interviewLanguage, setInterviewLanguage] = useState<MentorLanguage>(
    language === 'Kannada' ? 'Kannada' : language === 'Hindi' ? 'Hindi' : 'English'
  );
  const [difficulty, setDifficulty] = useState<MentorDifficulty>('Intermediate');
  const [isGeneratingQuestion, setIsGeneratingQuestion] = useState(false);

  const initialQuestions: Record<string, Record<string, string>> = {
    'Frontend React Developer': {
      screening: 'Could you give a brief 1-minute introduction of yourself and why you want to work as a Frontend React Developer?',
      technical: 'Can you explain the difference between state and props in React, and how you decide where state should live in a component tree?',
      behavioral: 'Tell me about a time you faced a difficult UI layout bug or merge conflict close to a deadline. How did you resolve it?'
    },
    'Python & AI Trainee': {
      screening: 'What sparked your interest in Python and AI, and what machine learning projects have you built recently?',
      technical: 'How do you handle missing or null data when working with Pandas DataFrames in Python, and when would you drop vs impute values?',
      behavioral: 'Describe a project where your initial model had poor accuracy. What steps did you take to diagnose and improve performance?'
    },
    'Digital Marketing Associate': {
      screening: 'Walk me through your background in social media and content marketing. What campaigns are you most proud of?',
      technical: 'How would you measure the return on ad spend (ROAS) for an Instagram campaign with a monthly budget of ₹20,000?',
      behavioral: 'Tell me about a campaign that underperformed. How did you pivot the creative copy or audience targeting?'
    },
    'Financial Analyst & Tally': {
      screening: 'Why are you pursuing a career in corporate accounting and financial reporting?',
      technical: 'Can you explain the three Golden Rules of Accounting with practical examples of ledger vouchers in Tally?',
      behavioral: 'Tell me about an instance where you identified a reconciliation discrepancy in accounts. How did you trace and correct it?'
    },
    'Customer Success Specialist': {
      screening: 'What makes you an effective communicator, and how do you build rapport with clients over calls and email?',
      technical: 'What key metrics do you track to measure customer health and satisfaction (e.g., CSAT, NPS, churn rate)?',
      behavioral: 'Tell me about a time a customer was angry with a technical outage. How did you de-escalate and restore their trust?'
    },
    'Government Aptitude & General Knowledge': {
      screening: 'Why are you aspiring for public service and administrative roles in India?',
      technical: 'Explain the constitutional significance of the Fundamental Rights in Article 19, and the reasonable restrictions that apply.',
      behavioral: 'If faced with competing public priorities and limited district budget, how would you prioritize welfare allocation?'
    }
  };

  const initialQuestionsKannada: Record<string, Record<string, string>> = {
    'Frontend React Developer': {
      screening: 'ನಿಮ್ಮ ಬಗ್ಗೆ 1 ನಿಮಿಷದಲ್ಲಿ ಪರಿಚಯ ನೀಡಿ ಮತ್ತು ಫ್ರಂಟ್‌ಎಂಡ್‌ ರಿಯಾಕ್ಟ್ ಡೆವಲಪರ್ ಆಗಲು ನಿಮ್ಮ ಆಸಕ್ತಿ ಏನು?',
      technical: 'ರಿಯಾಕ್ಟ್‌ನಲ್ಲಿ (React) ಸ್ಟೇಟ್ (State) ಮತ್ತು ಪ್ರಾಪ್ಸ್ (Props) ನಡುವಿನ ಪ್ರಮುಖ ವ್ಯತ್ಯಾಸವೇನು?',
      behavioral: 'ಪ್ರಾಜೆಕ್ಟ್ ಡೆಡ್‌ಲೈನ್ ಸಮೀಪಿಸಿದಾಗ ನೀವು ಎದುರಿಸಿದ ತಾಂತ್ರಿಕ ಸವಾಲನ್ನು ಹೇಗೆ ಪರಿಹರಿಸಿದ್ದೀರಿ?'
    },
    'Python & AI Trainee': {
      screening: 'ಪೈಥಾನ್ ಮತ್ತು ಕೃತಕ ಬುದ್ಧಿಮತ್ತೆ (AI) ಕಲಿಯಲು ನಿಮ್ಮ ಪ್ರೇರಣೆ ಏನು?',
      technical: 'ಪೈಥಾನ್ ಪಾಂಡಾಸ್‌ನಲ್ಲಿ (Pandas) ಕಾಣೆಯಾದ ಡೇಟಾವನ್ನು (Missing data) ನೀವು ಹೇಗೆ ನಿಭಾಯಿಸುತ್ತೀರಿ?',
      behavioral: 'ನಿರೀಕ್ಷಿತ ನಿಖರತೆ ಬರದಿದ್ದಾಗ ನಿಮ್ಮ AI ಮಾಡೆಲ್ ಅನ್ನು ಹೇಗೆ ಸುಧಾರಿಸಿದ್ದೀರಿ?'
    },
    'Digital Marketing Associate': {
      screening: 'ಡಿಜಿಟಲ್ ಮಾರ್ಕೆಟಿಂಗ್‌ನಲ್ಲಿ ನಿಮ್ಮ ಅನುಭವ ಮತ್ತು ನೀವು ನಡೆಸಿದ ಯಶಸ್ವಿ ಕ್ಯಾಂಪೇನ್‌ಗಳ ಬಗ್ಗೆ ತಿಳಿಸಿ.',
      technical: 'Instagram ಮತ್ತು Google Ads ನಲ್ಲಿ ROAS ಲೆಕ್ಕಾಚಾರವನ್ನು ಹೇಗೆ ಮಾಡುತ್ತೀರಿ?',
      behavioral: 'ಕ್ಯಾಂಪೇನ್ ಫಲಿತಾಂಶ ತೃಪ್ತಿಕರವಾಗಿಲ್ಲದಿದ್ದಾಗ ನೀವು ತೆಗೆದುಕೊಂಡ ತಕ್ಷಣದ ಕ್ರಮವೇನು?'
    },
    'Financial Analyst & Tally': {
      screening: 'ಕಾರ್ಪೊರೇಟ್ ಅಕೌಂಟಿಂಗ್ ಮತ್ತು ಹಣಕಾಸು ವಿಶ್ಲೇಷಣೆಯಲ್ಲಿ ನಿಮ್ಮ ಕರಿಯರ್ ಗುರಿಗಳೇನು?',
      technical: 'ಅಕೌಂಟಿಂಗ್‌ನ ಮೂರು ಗೋಲ್ಡನ್ ರೂಲ್‌ಗಳನ್ನು (Golden Rules) ಉದಾಹರಣೆಯೊಂದಿಗೆ ವಿವರಿಸಿ.',
      behavioral: 'ಲೆಕ್ಕ ಪರಿಶೋಧನೆಯಲ್ಲಿ ವ್ಯತ್ಯಾಸ ಕಂಡುಬಂದಾಗ ನೀವು ಅದನ್ನು ಹೇಗೆ ಸರಿಪಡಿಸಿದಿರಿ?'
    },
    'Customer Success Specialist': {
      screening: 'ಗ್ರಾಹಕರೊಂದಿಗೆ ಉತ್ತಮ ಸಂಬಂಧ ಬೆಳೆಸಲು ನಿಮ್ಮ ಸಂವಹನ ಕೌಶಲ್ಯಗಳು ಹೇಗೆ ನೆರವಾಗುತ್ತವೆ?',
      technical: 'ಗ್ರಾಹಕರ ತೃಪ್ತಿಯನ್ನು ಅಳೆಯಲು CSAT ಮತ್ತು NPS ಸ್ಕೋರ್‌ಗಳನ್ನು ಹೇಗೆ ಬಳಸುತ್ತೀರಿ?',
      behavioral: 'ಗ್ರಾಹಕರು ತಾಂತ್ರಿಕ ದೋಷದಿಂದ ಕೋಪಗೊಂಡಾಗ ಅವರನ್ನು ಹೇಗೆ ಶಾಂತಗೊಳಿಸಿದಿರಿ?'
    },
    'Government Aptitude & General Knowledge': {
      screening: 'ಭಾರತೀಯ ಸಾರ್ವಜನಿಕ ಸೇವೆಗಳು ಮತ್ತು ಆಡಳಿತ ಹುದ್ದೆಗಳಿಗೆ ಸೇರಲು ನಿಮ್ಮ ಪ್ರೇರಣೆ ಏನು?',
      technical: 'ಸಂವಿಧಾನದ 19ನೇ ವಿಧಿಯ ಮೂಲಭೂತ ಹಕ್ಕುಗಳ ಮಹತ್ವವನ್ನು ಸಂಕ್ಷಿಪ್ತವಾಗಿ ತಿಳಿಸಿ.',
      behavioral: 'ಸೀಮಿತ ಬಜೆಟ್‌ನಲ್ಲಿ ಸಾರ್ವಜನಿಕ ಕಲ್ಯಾಣ ಯೋಜನೆಗಳನ್ನು ನೀವು ಹೇಗೆ ಆದ್ಯತೆ ನೀಡುತ್ತೀರಿ?'
    }
  };

  const [selectedRole, setSelectedRole] = useState(roleOptions[0]);
  const [selectedStage, setSelectedStage] = useState('screening');
  const [currentQuestion, setCurrentQuestion] = useState(
    language === 'Kannada' 
      ? initialQuestionsKannada[roleOptions[0]]['screening'] 
      : initialQuestions[roleOptions[0]]['screening']
  );
  const [userAnswer, setUserAnswer] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [isSpeakingModel, setIsSpeakingModel] = useState<number | null>(null);
  const [questionCount, setQuestionCount] = useState(1);
  const [timerSeconds, setTimerSeconds] = useState(90);
  const [isTimerActive, setIsTimerActive] = useState(false);
  const [evalError, setEvalError] = useState<string | null>(null);
  const [voiceNotice, setVoiceNotice] = useState<string | null>(null);

  const [interviewHistory, setInterviewHistory] = useState<Array<{
    question: string;
    answer: string;
    score: number;
    scoreExplanation?: string;
    feedback: string;
    strengths?: string[];
    weakAreas?: string[];
    improvedAnswer: string;
    stage: string;
    difficulty: MentorDifficulty;
  }>>([]);

  const recognitionRef = useRef<any>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const submittingRef = useRef(false);

  const speechCode = INTERVIEW_LANGUAGES.find(l => l.id === interviewLanguage)?.speechCode || 'en-IN';

  // Reset history when authenticated user changes
  useEffect(() => {
    setInterviewHistory([]);
    setQuestionCount(1);
    setUserAnswer('');
    setEvalError(null);
  }, [user?.id]);

  // Sync question when role, stage or language changes
  useEffect(() => {
    const qMap = interviewLanguage === 'Kannada' ? initialQuestionsKannada : initialQuestions;
    const q = qMap[selectedRole]?.[selectedStage] || qMap[defaultRoles[0]]?.[selectedStage] || initialQuestions[defaultRoles[0]]['screening'];
    setCurrentQuestion(q);
    setUserAnswer('');
    setTimerSeconds(difficulty === 'Advanced' ? 120 : 90);
    setIsTimerActive(false);
  }, [selectedRole, selectedStage, interviewLanguage, difficulty]);

  // Timer countdown
  useEffect(() => {
    let interval: NodeJS.Timeout;
    if (isTimerActive && timerSeconds > 0) {
      interval = setInterval(() => {
        setTimerSeconds(prev => prev - 1);
      }, 1000);
    }
    return () => clearInterval(interval);
  }, [isTimerActive, timerSeconds]);

  // Voice speech recognition
  useEffect(() => {
    const SpeechRecognition = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (SpeechRecognition) {
      const recognition = new SpeechRecognition();
      recognition.continuous = false;
      recognition.interimResults = false;
      recognition.lang = speechCode;

      recognition.onresult = (event: any) => {
        const transcript = event.results[0][0].transcript;
        setUserAnswer(prev => prev ? `${prev} ${transcript}` : transcript);
        setIsListening(false);
      };

      recognition.onerror = () => setIsListening(false);
      recognition.onend = () => setIsListening(false);
      recognitionRef.current = recognition;
    }
  }, [speechCode]);

  const toggleListening = async () => {
    setVoiceNotice(null);

    if (recognitionRef.current) {
      if (isListening) {
        recognitionRef.current.stop();
        setIsListening(false);
      } else {
        try {
          recognitionRef.current.start();
          setIsListening(true);
          if (!isTimerActive) setIsTimerActive(true);
        } catch {
          setIsListening(false);
        }
      }
      return;
    }

    // Fallback: MediaRecorder -> backend Gemini speech-to-text transcription
    if (isListening && mediaRecorderRef.current) {
      mediaRecorderRef.current.stop();
      setIsListening(false);
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setVoiceNotice(
        interviewLanguage === 'Kannada'
          ? 'ಈ ಬ್ರೌಸರ್‌ನಲ್ಲಿ ಧ್ವನಿ ರೆಕಾರ್ಡಿಂಗ್ ಲಭ್ಯವಿಲ್ಲ. ದಯವಿಟ್ಟು ಕೆಳಗಿನ ಬಾಕ್ಸ್‌ನಲ್ಲಿ ನಿಮ್ಮ ಉತ್ತರವನ್ನು ಟೈಪ್ ಮಾಡಿ.'
          : 'Microphone recording is not supported in this browser. Please type your response below.'
      );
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
            reader.onerror = () => reject(new Error('Failed to read audio recording'));
            reader.readAsDataURL(blob);
          });
          const transcript = await transcribeAudioApi(base64, blob.type || 'audio/webm', interviewLanguage);
          if (transcript) {
            setUserAnswer((prev) => (prev ? `${prev} ${transcript}` : transcript));
          }
        } catch (err: any) {
          setVoiceNotice(err?.message || 'Audio transcription failed. Please type your answer.');
        } finally {
          setIsTranscribing(false);
        }
      };
      mediaRecorderRef.current = recorder;
      recorder.start();
      setIsListening(true);
      if (!isTimerActive) setIsTimerActive(true);
    } catch {
      setVoiceNotice('Microphone permission was denied or unavailable. Please type your answer.');
    }
  };

  const speakQuestion = (text: string) => {
    if ('speechSynthesis' in window) {
      if (isSpeaking) {
        window.speechSynthesis.cancel();
        setIsSpeaking(false);
        return;
      }
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = speechCode;
      utterance.rate = 1.0;
      utterance.onend = () => setIsSpeaking(false);
      utterance.onerror = () => setIsSpeaking(false);
      setIsSpeaking(true);
      window.speechSynthesis.speak(utterance);
    }
  };

  const speakModelAnswer = (text: string, index: number) => {
    if ('speechSynthesis' in window) {
      if (isSpeakingModel === index) {
        window.speechSynthesis.cancel();
        setIsSpeakingModel(null);
        return;
      }
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = speechCode;
      utterance.rate = 0.95;
      utterance.onend = () => setIsSpeakingModel(null);
      utterance.onerror = () => setIsSpeakingModel(null);
      setIsSpeakingModel(index);
      window.speechSynthesis.speak(utterance);
    }
  };

  const handleGenerateFreshQuestion = async () => {
    if (isGeneratingQuestion || isSubmitting) return;
    setIsGeneratingQuestion(true);
    setEvalError(null);
    try {
      const data = await generateInterviewQuestion(
        selectedRole,
        selectedStage,
        questionCount,
        interviewLanguage,
        difficulty,
        { skills: user?.skills || [], branch: user?.branch, education: user?.education }
      );
      if (data?.question) {
        setCurrentQuestion(data.question);
        setUserAnswer('');
        setTimerSeconds(data.timeLimitSeconds || (difficulty === 'Advanced' ? 120 : 90));
        setIsTimerActive(false);
      }
    } catch (err: any) {
      setEvalError(err?.message || 'Could not generate a new AI question right now. Please try again.');
    } finally {
      setIsGeneratingQuestion(false);
    }
  };

  const handleSubmitAnswer = async () => {
    if (!userAnswer.trim() || isSubmitting || submittingRef.current) return;
    submittingRef.current = true;
    setIsSubmitting(true);
    setEvalError(null);
    setIsTimerActive(false);

    try {
      const data = await practiceMockInterview(
        selectedRole,
        currentQuestion,
        userAnswer,
        `${selectedStage}-q${questionCount}`,
        interviewLanguage,
        difficulty,
        { skills: user?.skills || [], branch: user?.branch, education: user?.education }
      );

      const entry = {
        question: currentQuestion,
        answer: userAnswer,
        score: data.score,
        scoreExplanation: data.scoreExplanation,
        feedback: data.feedback,
        strengths: Array.isArray(data.strengths) ? data.strengths : [],
        weakAreas: Array.isArray(data.weakAreas) ? data.weakAreas : Array.isArray(data.improvements) ? data.improvements : [],
        improvedAnswer: data.improvedAnswer,
        stage: selectedStage,
        difficulty,
      };

      setInterviewHistory(prev => [entry, ...prev]);
      setUserAnswer('');
      setQuestionCount(prev => prev + 1);
      setTimerSeconds(difficulty === 'Advanced' ? 120 : 90);

      if (data.nextQuestion) {
        setCurrentQuestion(data.nextQuestion);
      }

      // Award XP
      const currentBadges = user?.badges || [];
      updateUser({
        xpPoints: (user?.xpPoints ?? 0) + 75,
        badges: currentBadges.includes('Interview Ace') ? currentBadges : [...currentBadges, 'Interview Ace']
      });
    } catch (err: any) {
      setEvalError(err?.message || 'Failed to evaluate your answer with AI. Please try again.');
    } finally {
      submittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-16">
      
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-orange-100 text-[#FF7A00] text-xs font-bold mb-1.5">
            <Mic className="w-3.5 h-3.5" />
            <span>AI Voice &amp; Speech Interview Coach</span>
          </div>
          <h1 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight flex items-center gap-2">
            <span>AI Mock Interview Simulator</span>
          </h1>
          <p className="text-xs sm:text-sm text-slate-500">
            Practice Technical, HR, and STAR interviews across Beginner, Intermediate &amp; Advanced difficulty levels with scored feedback
          </p>
        </div>

        {/* Controls: Language, Difficulty & Role */}
        <div className="flex items-center gap-2.5 self-start lg:self-auto flex-wrap">
          <select
            value={interviewLanguage}
            onChange={(e) => setInterviewLanguage(e.target.value as MentorLanguage)}
            aria-label="Interview Language"
            className="py-2 px-3 text-xs font-bold bg-white border border-slate-200 rounded-xl outline-hidden focus:border-[#FF7A00] text-slate-800 shadow-xs cursor-pointer"
          >
            {INTERVIEW_LANGUAGES.map((lang) => (
              <option key={lang.id} value={lang.id}>{lang.label}</option>
            ))}
          </select>

          <div className="flex items-center bg-slate-100 p-1 rounded-xl border border-slate-200/70">
            {DIFFICULTY_LEVELS.map((lvl) => (
              <button
                key={lvl.id}
                type="button"
                onClick={() => setDifficulty(lvl.id)}
                title={lvl.hint}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                  difficulty === lvl.id
                    ? 'bg-[#FF7A00] text-white shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {lvl.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <span className="text-xs font-bold text-slate-500">Role:</span>
            <select
              value={selectedRole}
              onChange={(e) => setSelectedRole(e.target.value)}
              className="py-2 px-3 text-xs font-bold bg-white border border-slate-200 rounded-xl outline-hidden focus:border-[#FF7A00] text-slate-800 shadow-xs cursor-pointer max-w-[220px]"
            >
              {roleOptions.map((r) => (
                <option key={r} value={r}>{r}</option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* Round / Stage Selector Tabs */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        {INTERVIEW_STAGES.map((st) => (
          <button
            key={st.id}
            onClick={() => setSelectedStage(st.id)}
            className={`p-3.5 rounded-2xl border text-left transition-all cursor-pointer ${
              selectedStage === st.id
                ? 'bg-gradient-to-br from-orange-50 to-amber-50/60 border-[#FF7A00] shadow-xs ring-2 ring-orange-200'
                : 'bg-white border-slate-200 hover:border-slate-300'
            }`}
          >
            <div className="flex items-center justify-between">
              <span className={`text-xs font-black ${selectedStage === st.id ? 'text-[#FF7A00]' : 'text-slate-800'}`}>
                {st.label}
              </span>
              {selectedStage === st.id && (
                <span className="w-2 h-2 rounded-full bg-[#FF7A00] animate-pulse" />
              )}
            </div>
            <p className="text-[11px] text-slate-500 mt-1 line-clamp-1">{st.desc}</p>
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        
        {/* Left Column: Active Question & Input */}
        <div className="lg:col-span-7 space-y-4">
          
          <div className="bg-white p-5 sm:p-6 rounded-3xl border border-slate-200/90 shadow-xs space-y-5">
            
            {/* Question Card */}
            <div className="bg-gradient-to-br from-orange-50/90 via-amber-50/50 to-white p-5 rounded-2xl border border-orange-200/80 space-y-3">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-[10px] font-black text-[#FF7A00] uppercase tracking-wider bg-white px-2.5 py-0.5 rounded-md shadow-2xs border border-orange-100">
                    Question #{questionCount}
                  </span>
                  <span className="text-[11px] text-slate-500 font-semibold capitalize">
                    {selectedStage} • {difficulty}
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleGenerateFreshQuestion}
                    disabled={isGeneratingQuestion || isSubmitting}
                    className="flex items-center gap-1 text-[11px] font-bold px-2.5 py-1 rounded-lg bg-white hover:bg-orange-50 border border-orange-200 text-[#FF7A00] transition-colors cursor-pointer disabled:opacity-50"
                    title="Generate a fresh AI interview question calibrated to this difficulty"
                  >
                    {isGeneratingQuestion ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <RotateCcw className="w-3.5 h-3.5" />
                    )}
                    <span>New AI Question</span>
                  </button>

                  {/* Practice Timer */}
                  <button
                    onClick={() => setIsTimerActive(!isTimerActive)}
                    className="flex items-center gap-1 text-[11px] font-bold px-2.5 py-1 rounded-lg bg-white/80 border border-slate-200 text-slate-600 hover:bg-white cursor-pointer"
                    title="Toggle Timer"
                  >
                    <Timer className="w-3.5 h-3.5 text-[#FF7A00]" />
                    <span>{timerSeconds}s</span>
                  </button>

                  <button
                    onClick={() => speakQuestion(currentQuestion)}
                    className="p-1.5 rounded-lg bg-white/90 hover:bg-white text-slate-700 hover:text-[#0284C7] text-xs font-semibold flex items-center gap-1 transition-colors border border-slate-200/80 cursor-pointer"
                    title="Read aloud"
                  >
                    {isSpeaking ? <VolumeX className="w-3.5 h-3.5 text-red-500" /> : <Volume2 className="w-3.5 h-3.5 text-[#0284C7]" />}
                    <span className="text-[11px]">Listen</span>
                  </button>
                </div>
              </div>

              <h2 className="text-sm sm:text-base font-bold text-slate-900 leading-snug">
                &quot;{currentQuestion}&quot;
              </h2>
            </div>

            {/* Answer Input */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-xs font-bold text-slate-700">
                  Your Response (Speak via Mic or Type):
                </label>
                <span className="text-[11px] text-slate-400 font-medium">
                  {userAnswer.split(/\s+/).filter(Boolean).length} words
                </span>
              </div>

              <textarea
                value={userAnswer}
                onChange={(e) => {
                  setUserAnswer(e.target.value);
                  if (!isTimerActive && e.target.value.length === 1) setIsTimerActive(true);
                }}
                rows={6}
                placeholder={isListening ? 'Listening to your microphone... Speak clearly.' : 'Type your answer or click "Speak Answer" to dictate response...'}
                className="w-full p-4 text-xs bg-slate-50 border border-slate-200 rounded-2xl outline-hidden focus:border-[#FF7A00] focus:bg-white text-slate-900 leading-relaxed transition-all"
              />
            </div>

            {(evalError || voiceNotice) && (
              <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-800 text-xs flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
                  <span>{evalError || voiceNotice}</span>
                </div>
                <button
                  type="button"
                  onClick={() => { setEvalError(null); setVoiceNotice(null); }}
                  className="text-red-700 font-bold hover:underline shrink-0 cursor-pointer"
                >
                  Dismiss
                </button>
              </div>
            )}

            {/* Controls */}
            <div className="flex items-center justify-between gap-3 pt-1">
              <button
                type="button"
                onClick={toggleListening}
                disabled={isTranscribing}
                className={`py-2.5 px-4 rounded-xl border text-xs font-bold flex items-center gap-2 transition-all cursor-pointer disabled:opacity-50 ${
                  isListening
                    ? 'bg-red-500 text-white border-red-500 animate-pulse'
                    : 'bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-200'
                }`}
              >
                {isTranscribing ? (
                  <Loader2 className="w-4 h-4 animate-spin text-[#FF7A00]" />
                ) : isListening ? (
                  <MicOff className="w-4 h-4" />
                ) : (
                  <Mic className="w-4 h-4 text-[#FF7A00]" />
                )}
                <span>{isTranscribing ? 'Transcribing...' : isListening ? 'Stop Recording' : 'Speak Answer'}</span>
              </button>

              <button
                onClick={handleSubmitAnswer}
                disabled={!userAnswer.trim() || isSubmitting}
                className="py-2.5 px-6 rounded-xl bg-gradient-to-r from-[#FF7A00] to-[#E06900] disabled:opacity-40 text-white text-xs font-bold shadow-md shadow-orange-500/20 hover:shadow-orange-500/35 transition-all flex items-center gap-2 cursor-pointer"
              >
                {isSubmitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Evaluating with AI...</span>
                  </>
                ) : (
                  <>
                    <Send className="w-4 h-4" />
                    <span>Submit & Get Evaluation (+75 XP)</span>
                  </>
                )}
              </button>
            </div>

          </div>

        </div>

        {/* Right Column: Instant Feedback & History */}
        <div className="lg:col-span-5 space-y-4">
          <div className="text-xs font-bold text-slate-500 uppercase tracking-wider px-1">
            Interview Evaluation History ({interviewHistory.length})
          </div>

          {interviewHistory.length === 0 ? (
            <div className="bg-white p-8 rounded-3xl border border-slate-200 text-center space-y-3">
              <div className="w-14 h-14 rounded-2xl bg-orange-50 text-[#FF7A00] flex items-center justify-center mx-auto">
                <Sparkles className="w-7 h-7" />
              </div>
              <h3 className="text-sm font-bold text-slate-800">
                Awaiting First Answer
              </h3>
              <p className="text-xs text-slate-500 max-w-xs mx-auto leading-relaxed">
                Submit an answer to question #1. Gemini AI will evaluate your clarity, relevance, and suggest an improved STAR exemplar answer.
              </p>
            </div>
          ) : (
            interviewHistory.map((item, idx) => (
              <div
                key={idx}
                className="bg-white p-5 rounded-3xl border border-slate-200/90 shadow-2xs space-y-4 animate-in fade-in"
              >
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                    Question #{interviewHistory.length - idx} • {item.stage} • {item.difficulty}
                  </span>
                  <div className="flex items-center gap-1.5 bg-orange-50 border border-orange-200 px-3 py-1 rounded-full text-xs font-black text-[#FF7A00]">
                    <span>Score: {item.score} / 10</span>
                  </div>
                </div>

                {item.scoreExplanation && (
                  <p className="text-[11px] text-slate-600 font-medium bg-orange-50/40 px-3 py-2 rounded-xl border border-orange-100">
                    {item.scoreExplanation}
                  </p>
                )}

                <p className="text-xs font-bold text-slate-900 italic">
                  &quot;{item.question}&quot;
                </p>

                <div className="bg-slate-50 p-3 rounded-xl border border-slate-100 text-xs text-slate-600">
                  <strong className="text-slate-800 block mb-0.5">Your Answer:</strong>
                  {item.answer}
                </div>

                {item.strengths && item.strengths.length > 0 && (
                  <div className="space-y-1">
                    <div className="text-[11px] font-bold text-emerald-700 flex items-center gap-1">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                      <span>Strengths</span>
                    </div>
                    <ul className="space-y-1 text-[11px] text-slate-700 bg-emerald-50/50 p-2.5 rounded-xl border border-emerald-100">
                      {item.strengths.map((s, sIdx) => (
                        <li key={sIdx} className="flex items-start gap-1.5">
                          <span className="text-emerald-600 font-bold">•</span>
                          <span>{s}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {item.weakAreas && item.weakAreas.length > 0 && (
                  <div className="space-y-1">
                    <div className="text-[11px] font-bold text-amber-700 flex items-center gap-1">
                      <AlertCircle className="w-3.5 h-3.5 text-amber-500" />
                      <span>Weak Areas to Improve</span>
                    </div>
                    <ul className="space-y-1 text-[11px] text-slate-700 bg-amber-50/60 p-2.5 rounded-xl border border-amber-200/70">
                      {item.weakAreas.map((w, wIdx) => (
                        <li key={wIdx} className="flex items-start gap-1.5">
                          <span className="text-amber-600 font-bold">•</span>
                          <span>{w}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                <div className="space-y-1.5">
                  <div className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                    <TrendingUp className="w-3.5 h-3.5 text-[#FF7A00]" />
                    <span>Detailed Coaching Feedback:</span>
                  </div>
                  <p className="text-xs text-slate-700 leading-relaxed bg-slate-50 p-3 rounded-xl border border-slate-200/70">
                    {item.feedback}
                  </p>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <div className="text-xs font-bold text-[#0284C7] flex items-center gap-1.5">
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>Stronger STAR Exemplar Answer:</span>
                    </div>

                    <button
                      onClick={() => speakModelAnswer(item.improvedAnswer, idx)}
                      className="text-[10px] text-[#0284C7] hover:underline flex items-center gap-1 font-semibold cursor-pointer"
                    >
                      {isSpeakingModel === idx ? <VolumeX className="w-3 h-3 text-red-500" /> : <Volume1 className="w-3 h-3" />}
                      <span>{isSpeakingModel === idx ? 'Stop' : 'Listen'}</span>
                    </button>
                  </div>

                  <p className="text-xs text-slate-800 leading-relaxed bg-[#E6F4FF]/70 p-3.5 rounded-xl border border-sky-100 font-medium">
                    {item.improvedAnswer}
                  </p>
                </div>

              </div>
            ))
          )}
        </div>

      </div>

    </div>
  );
};
