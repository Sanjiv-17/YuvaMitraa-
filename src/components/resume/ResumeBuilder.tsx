import React, { useState, useRef } from 'react';
import { 
  FileText, 
  Sparkles, 
  CheckCircle2, 
  AlertCircle, 
  Download, 
  Upload, 
  Trash2, 
  Check, 
  Loader2,
  RefreshCw,
  Award,
  BookOpen,
  Wand2,
  Copy,
  PlusCircle,
  FileCheck,
  ChevronRight,
  TrendingUp,
  FileUp,
  Save,
  GraduationCap,
  Briefcase,
  FolderGit2
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { ResumeAnalysisResult, StudentProject } from '../../types';
import { reviewResumeWithATS, uploadResumeApi, generateResumeFromProfile, enhanceResumeBullet } from '../../services/api';
import { suggestResourcesForMissingSkills } from '../../services/matchingEngine';
import { extractPdfResumeText } from '../../utils/resumeParser';
import {
  auth,
  onAuthStateChanged,
  saveExtractedResumeToFirestore,
  getSavedResumeFromFirestore
} from '../../services/firebase';
import { LastUpdatedBadge } from '../common/LastUpdatedBadge';

const RESUME_PRESETS = [
  {
    name: 'Frontend Developer',
    role: 'Frontend React Developer / Intern',
    text: `[FULL NAME]
your.email@domain.com | +91 XXXXX XXXXX | New Delhi, India
GitHub: github.com/username | LinkedIn: linkedin.com/in/username

PROFESSIONAL SUMMARY
Proactive 3rd-year Computer Science undergraduate with hands-on experience building modern, responsive web applications using React, TypeScript, and Tailwind CSS. Passionate about performant UI/UX, clean code architecture, and REST API integration.

TECHNICAL SKILLS
• Languages: JavaScript (ES6+), TypeScript, HTML5, CSS3, Python Basics
• Frameworks & Libraries: React, Vite, Redux Toolkit, Tailwind CSS, Node.js Basics
• Developer Tools: Git, GitHub, VS Code, Postman, Vite, Vercel, npm
• Core Concepts: REST APIs, Responsive Web Design, Component Lifecycle, DOM Manipulation

PROJECTS
YuvaMitraa Career & Internship Finder Platform (React, Tailwind CSS, Node.js)
• Engineered responsive frontend web portal connecting 10,000+ youth with verified district-level internships.
• Integrated geolocation radius calculations (5km to 50km) and smart AI eligibility scoring for jobs.
• Decreased mobile load time by 32% using code-splitting and asset optimization.

College Campus Placement Portal (React, Firebase)
• Built real-time application tracker for 500+ college peers with role-based access for students and recruiters.
• Automated resume PDF generation and interview notification triggers.

EDUCATION
B.Tech in Computer Science & Engineering (2023 - 2027)
National Institute of Technology | Current CGPA: 8.6/10.0`
  },
  {
    name: 'Python & AI Trainee',
    role: 'Python & AI Engineer Intern',
    text: `PRIYA VERMA
priya.verma@example.com | +91 9811223344 | Bengaluru, India
GitHub: github.com/priyaverma-ai | LinkedIn: linkedin.com/in/priyaverma

PROFESSIONAL SUMMARY
Aspiring Data Scientist and Python Developer skilled in machine learning workflows, data visualization, and predictive modeling. Experienced with Pandas, NumPy, Scikit-Learn, and building generative AI prototypes.

TECHNICAL SKILLS
• Programming: Python, SQL, C++, Bash
• Data & ML: Pandas, NumPy, Scikit-Learn, Matplotlib, Seaborn, OpenCV basics
• AI & LLMs: Gemini API, Prompt Engineering, Retrieval-Augmented Generation (RAG)
• Databases & Cloud: PostgreSQL, SQLite, Google Cloud Platform basics

PROJECTS
Automated Resume ATS Parser & Skill Matcher (Python, Flask, Scikit-Learn)
• Developed NLP pipeline processing 200+ resume PDFs to extract skill taxonomies using TF-IDF and Cosine Similarity.
• Achieved 88% accuracy in ranking candidate match score against real corporate job postings.

Crop Disease Detection Model (Python, TensorFlow, Streamlit)
• Trained Convolutional Neural Network (CNN) on 5,000 leaf images with 92% validation accuracy.
• Deployed interactive Streamlit web application used by regional agriculture student volunteers.

EDUCATION
B.Sc (Hons) in Computer Science & Data Analytics (2023 - 2026)
Delhi University | CGPA: 8.9/10.0`
  },
  {
    name: 'Digital Marketing & Growth',
    role: 'Digital Marketing Executive / Intern',
    text: `ROHAN MEHTA
rohan.m@example.com | +91 9711556677 | Mumbai, India

PROFESSIONAL SUMMARY
Results-driven Digital Marketing Trainee with hands-on experience in Search Engine Optimization (SEO), Meta & Google Ads performance marketing, and data-driven youth audience engagement.

CORE COMPETENCIES
• Inbound Marketing: On-Page & Off-Page SEO, Content Strategy, Keyword Research (Ahrefs, Semrush)
• Paid Advertising: Google Ads (Search & Display), Meta Ads Manager, Performance Campaigns
• Analytics: Google Analytics 4 (GA4), Google Tag Manager, Looker Studio Dashboards
• Creative & Tools: Canva, WordPress, Mailchimp, Figma Basics

KEY CAMPAIGNS & ACHIEVEMENTS
Youth Skill Conclave Social Campaign
• Managed ₹40,000 ad budget across Instagram and LinkedIn, generating 2,400+ qualified student registrations.
• Maintained ₹16.60 Cost Per Lead (CPL), beating industry benchmarks by 28%.
• Published 15 SEO-optimized career guide blog posts driving 18,000 organic monthly impressions.

EDUCATION
Bachelor of Business Administration (BBA) - Marketing (2023 - 2026)
Mumbai University | Aggregate: 82%`
  }
];

export const ResumeBuilder: React.FC = () => {
  const { user, updateUser, authToken, courses, jobs, setSelectedCourseForPlayer, setActiveTab } = useApp();

  const [targetRole, setTargetRole] = useState(user?.preferredRoles?.[0] || 'Frontend React Developer / Intern');
  const [selectedJobId, setSelectedJobId] = useState<string>('');
  const [resumeText, setResumeText] = useState(user?.resumeText || '');
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [isSavingResume, setIsSavingResume] = useState(false);
  const [profileSyncedNotice, setProfileSyncedNotice] = useState<string | null>(null);
  const [resumeError, setResumeError] = useState<string | null>(null);
  const [atsResult, setAtsResult] = useState<ResumeAnalysisResult | null>(null);

  // Bullet Enhancer states
  const [rawBullet, setRawBullet] = useState('');
  const [enhancedBullets, setEnhancedBullets] = useState<string[]>([]);
  const [isEnhancing, setIsEnhancing] = useState(false);
  const [isGeneratingProfile, setIsGeneratingProfile] = useState(false);
  const [copiedIndex, setCopiedIndex] = useState<number | null>(null);

  // Client-side PDF extraction & saved resume states
  const [savedResumeName, setSavedResumeName] = useState<string | null>(
    auth.currentUser && user?.resumeFileName ? user.resumeFileName : null
  );
  const [isDragging, setIsDragging] = useState(false);
  const [isReadingResume, setIsReadingResume] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [signInPrompt, setSignInPrompt] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // On page load (and auth changes), auto-fill Resume Content strictly for the authenticated user's UID
  React.useEffect(() => {
    let cancelled = false;
    const expectedUid = user?.id;
    if (!expectedUid) {
      setResumeText('');
      setSavedResumeName(null);
      return;
    }

    const loadSavedResume = async (uid: string) => {
      if (!uid || uid !== expectedUid) return;
      try {
        const saved = await getSavedResumeFromFirestore(uid);
        if (cancelled) return;
        if (!auth.currentUser || auth.currentUser.uid !== uid || user?.id !== uid) return;
        if (saved && saved.text) {
          setResumeText(saved.text);
          setSavedResumeName(saved.fileName || 'resume.pdf');
          updateUser({
            resumeFileName: saved.fileName,
            resumeText: saved.text,
            resumeUpdatedAt: saved.updatedAt,
          });
        } else if (user?.resumeText && user?.resumeFileName) {
          setResumeText(user.resumeText);
          setSavedResumeName(user.resumeFileName);
        }
      } catch {
        // Non-fatal read error; local context fallback remains available
      }
    };

    if (auth.currentUser && auth.currentUser.uid === expectedUid) {
      void loadSavedResume(auth.currentUser.uid);
    } else {
      setResumeText(user?.resumeText || '');
      setSavedResumeName(user?.resumeFileName || null);
    }

    const unsub = onAuthStateChanged(auth, (fbUser) => {
      if (fbUser && fbUser.uid === expectedUid) {
        setSignInPrompt(null);
        void loadSavedResume(fbUser.uid);
      } else if (!fbUser) {
        setSavedResumeName(null);
      }
    });

    return () => {
      cancelled = true;
      unsub();
    };
  }, [user?.id]);

  // Generate complete resume from student profile & record updated timestamp on save
  const handleGenerateFromProfile = async () => {
    setIsGeneratingProfile(true);
    setResumeError(null);
    try {
      const data = await generateResumeFromProfile(user, targetRole);
      if (data && data.resumeText) {
        setResumeText(data.resumeText);
        const generatedFileName = savedResumeName || `${(user?.name || 'Resume').replace(/\s+/g, '_')}_AI_Resume.txt`;
        let nextUpdatedAt = user?.resumeUpdatedAt || '';

        if (auth.currentUser && auth.currentUser.uid === user?.id) {
          try {
            const saved = await saveExtractedResumeToFirestore(auth.currentUser.uid, {
              fileName: generatedFileName,
              text: data.resumeText,
            });
            nextUpdatedAt = saved.updatedAt;
            setSavedResumeName(saved.fileName);
            if (authToken) {
              uploadResumeApi(authToken, {
                resumeFileName: saved.fileName,
                resumeText: saved.text,
                resumeUpdatedAt: saved.updatedAt,
              }).catch(() => {});
            }
          } catch {
            // Non-fatal if Firestore offline
          }
        } else if (authToken) {
          try {
            const apiRes = await uploadResumeApi(authToken, {
              resumeFileName: generatedFileName,
              resumeText: data.resumeText,
            });
            nextUpdatedAt = apiRes?.resumeUpdatedAt || apiRes?.user?.resumeUpdatedAt || new Date().toISOString();
            setSavedResumeName(generatedFileName);
          } catch {
            // Non-fatal
          }
        }

        const currentBadges = user?.badges || [];
        updateUser({
          resumeFileName: generatedFileName,
          resumeText: data.resumeText,
          ...(nextUpdatedAt ? { resumeUpdatedAt: nextUpdatedAt } : {}),
          xpPoints: (user?.xpPoints ?? 0) + 100,
          badges: currentBadges.includes('AI Resume Pioneer') ? currentBadges : [...currentBadges, 'AI Resume Pioneer']
        });
      }
    } catch (err: any) {
      setResumeError(err?.message || 'Failed to generate resume from profile. Please try again.');
    } finally {
      setIsGeneratingProfile(false);
    }
  };

  // Extract PDF text in-browser via pdf.js and save with Firestore serverTimestamp() (users/{uid}/resume/current)
  const handleFileUpload = async (file: File) => {
    if (!file) return;
    setResumeError(null);
    setStatusMessage(null);
    setSignInPrompt(null);
    setIsReadingResume(true);

    try {
      const extracted = await extractPdfResumeText(file);

      setResumeText(extracted.text);

      if (typeof auth.authStateReady === 'function') {
        await auth.authStateReady();
      }

      const currentUser = auth.currentUser;
      if (!currentUser) {
        if (authToken) {
          const apiRes = await uploadResumeApi(authToken, {
            resumeFileName: extracted.fileName,
            resumeText: extracted.text,
          });
          const serverTs = apiRes?.resumeUpdatedAt || apiRes?.user?.resumeUpdatedAt || new Date().toISOString();
          setSavedResumeName(extracted.fileName);
          updateUser({
            resumeFileName: extracted.fileName,
            resumeText: extracted.text,
            resumeUpdatedAt: serverTs,
          });
          setStatusMessage('Resume loaded & saved ✓');
          return;
        }
        setStatusMessage('Resume loaded ✓');
        setSignInPrompt('Sign in to save your resume.');
        return;
      }

      const saved = await saveExtractedResumeToFirestore(currentUser.uid, {
        fileName: extracted.fileName,
        text: extracted.text,
      });

      setSavedResumeName(saved.fileName);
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

      setStatusMessage('Resume loaded ✓');
    } catch (err: any) {
      setResumeError(
        err?.message ||
          'No readable text found in this PDF. Please paste your resume text manually in the Resume Content box.'
      );
    } finally {
      setIsReadingResume(false);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      handleFileUpload(e.dataTransfer.files[0]);
    }
  };

  const handleRunATSCheck = async () => {
    if (isAnalyzing) return;
    setIsAnalyzing(true);
    setResumeError(null);
    setProfileSyncedNotice(null);
    try {
      const matchedJob = selectedJobId ? jobs.find((j) => j.id === selectedJobId) || null : null;
      const selectedJobPayload = matchedJob
        ? {
            id: matchedJob.id,
            title: matchedJob.title,
            company: matchedJob.company,
            location: matchedJob.location,
            requiredSkills: matchedJob.requiredSkills,
            eligibility: matchedJob.eligibility,
            description: matchedJob.description,
          }
        : null;

      const data = await reviewResumeWithATS(resumeText, targetRole, selectedJobPayload);
      setAtsResult(data);
      const currentBadges = user?.badges || [];
      updateUser({
        resumeText,
        xpPoints: (user?.xpPoints ?? 0) + 50,
        badges: currentBadges.includes('ATS Pro') ? currentBadges : [...currentBadges, 'ATS Pro']
      });
    } catch (err: any) {
      setResumeError(err?.message || 'Resume analysis failed. Please check your connection and try again.');
    } finally {
      setIsAnalyzing(false);
    }
  };

  // Persist manual resume text edits under the authenticated user's UID with serverTimestamp
  const handleSaveResumeEdits = async () => {
    if (!resumeText.trim() || isSavingResume) return;
    setIsSavingResume(true);
    setResumeError(null);
    setStatusMessage(null);
    try {
      const fileName = savedResumeName || `${(user?.name || 'Resume').replace(/\s+/g, '_')}_Resume.txt`;
      let updatedIso = new Date().toISOString();
      if (auth.currentUser && auth.currentUser.uid === user?.id) {
        const saved = await saveExtractedResumeToFirestore(auth.currentUser.uid, {
          fileName,
          text: resumeText,
        });
        updatedIso = saved.updatedAt;
        setSavedResumeName(saved.fileName);
        if (authToken) {
          uploadResumeApi(authToken, {
            resumeFileName: saved.fileName,
            resumeText: saved.text,
            resumeUpdatedAt: saved.updatedAt,
          }).catch(() => {});
        }
      } else if (authToken) {
        const apiRes = await uploadResumeApi(authToken, {
          resumeFileName: fileName,
          resumeText,
        });
        updatedIso = apiRes?.resumeUpdatedAt || apiRes?.user?.resumeUpdatedAt || updatedIso;
        setSavedResumeName(fileName);
      }
      updateUser({
        resumeFileName: fileName,
        resumeText,
        resumeUpdatedAt: updatedIso,
      });
      setStatusMessage('Resume saved securely to your account ✓');
    } catch (err: any) {
      setResumeError(err?.message || 'Failed to save resume changes.');
    } finally {
      setIsSavingResume(false);
    }
  };

  // Sync extracted resume skills, education, and projects into the student's profile
  const handleSyncExtractedToProfile = () => {
    const ext = atsResult?.extractedProfile;
    if (!ext) return;

    const mergedSkills = Array.from(
      new Set([
        ...(user?.skills || []),
        ...(Array.isArray(ext.skills) ? ext.skills.map(s => String(s).trim()).filter(Boolean) : []),
      ])
    ).slice(0, 40);

    const existingProjects = user?.projects || [];
    const existingTitles = new Set(existingProjects.map(p => p.title.toLowerCase().trim()));
    const newProjects: StudentProject[] = (Array.isArray(ext.projects) ? ext.projects : [])
      .filter(p => p?.title && !existingTitles.has(p.title.toLowerCase().trim()))
      .slice(0, 5)
      .map((p, idx) => ({
        id: `proj-res-${Date.now()}-${idx}`,
        title: String(p.title).trim(),
        description: String(p.summary || '').trim(),
        technologies: Array.isArray(p.technologies) ? p.technologies.map(String) : [],
      }));

    const patch: Partial<typeof user> = {
      skills: mergedSkills,
      projects: [...existingProjects, ...newProjects],
    };
    if (!user?.education && Array.isArray(ext.education) && ext.education[0]) {
      patch.education = String(ext.education[0]).slice(0, 120);
    }

    updateUser(patch);
    setProfileSyncedNotice(
      `Synced ${mergedSkills.length} skills${newProjects.length > 0 ? ` and ${newProjects.length} new project(s)` : ''} to your student profile.`
    );
  };

  // 1-Click Insert Missing Keyword
  const handleAddKeywordToResume = (kw: string) => {
    setResumeText((prev: string) => {
      if (prev.includes(kw)) return prev;
      return `${prev}\n• Added Skill Keyword: ${kw}`;
    });
    const currentSkills = user?.skills || [];
    if (!currentSkills.includes(kw)) {
      updateUser({ skills: [...currentSkills, kw] });
    }
  };

  // AI Bullet Point Enhancer
  const handleEnhanceBullet = async () => {
    if (!rawBullet.trim() || isEnhancing) return;
    setIsEnhancing(true);
    setResumeError(null);

    try {
      const res = await enhanceResumeBullet(rawBullet, targetRole);
      if (res && Array.isArray(res.enhancedBullets) && res.enhancedBullets.length > 0) {
        setEnhancedBullets(res.enhancedBullets);
      } else {
        setResumeError('AI returned no enhanced bullet points. Please refine your input and try again.');
      }
    } catch (err: any) {
      setResumeError(err?.message || 'Failed to enhance bullet point with AI.');
    } finally {
      setIsEnhancing(false);
    }
  };

  const handleCopyBullet = (text: string, index: number) => {
    navigator.clipboard.writeText(`• ${text}`);
    setCopiedIndex(index);
    setTimeout(() => setCopiedIndex(null), 1500);
  };

  const handleInsertBulletToResume = (text: string) => {
    setResumeText((prev: string) => `${prev}\n• ${text}`);
  };

  const handleDownloadResumePDF = async () => {
    if (!resumeText.trim()) {
      setResumeError('Please enter or generate resume content before downloading a PDF.');
      return;
    }
    const { default: jsPDF } = await import('jspdf');
    const doc = new jsPDF();
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(18);
    doc.text((user.name || 'Candidate').toUpperCase(), 15, 20);

    doc.setFontSize(9.5);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(100, 116, 139);
    const contactLine = [user.email, user.phone, user.location].filter(Boolean).join(' | ');
    if (contactLine) {
      doc.text(contactLine, 15, 26);
    }

    doc.setDrawColor(255, 122, 0);
    doc.setLineWidth(0.8);
    doc.line(15, 30, 195, 30);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    doc.setTextColor(30, 41, 59);

    const splitLines = doc.splitTextToSize(resumeText, 180);
    doc.text(splitLines, 15, 38);

    doc.save(`${(user.name || 'Resume').replace(/\s+/g, '_')}_YuvaMitraa_Resume.pdf`);
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-16">
      
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-orange-100 text-[#FF7A00] text-xs font-bold mb-1.5">
            <Sparkles className="w-3.5 h-3.5" />
            <span>AI Resume Optimization Suite</span>
          </div>
          <h1 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight flex items-center gap-2">
            <span>AI Resume Analyzer & ATS Builder</span>
          </h1>
          <p className="text-xs sm:text-sm text-slate-500">
            Upload your resume, audit recruiter ATS compatibility scores, and generate quantified STAR bullet points
          </p>
        </div>

        <div className="flex items-center gap-2.5 self-start sm:self-auto flex-wrap">
          <button
            onClick={handleGenerateFromProfile}
            disabled={isGeneratingProfile}
            className="px-4 py-2.5 rounded-xl bg-orange-50 border border-orange-200 hover:bg-orange-100 text-[#FF7A00] font-bold text-xs flex items-center gap-1.5 shadow-2xs cursor-pointer transition-colors disabled:opacity-50"
            title="Auto-generate an ATS-optimized resume using your verified student profile"
          >
            {isGeneratingProfile ? (
              <Loader2 className="w-4 h-4 animate-spin text-[#FF7A00]" />
            ) : (
              <Wand2 className="w-4 h-4 text-[#FF7A00]" />
            )}
            <span>{isGeneratingProfile ? 'Generating Resume...' : 'Generate from Profile'}</span>
          </button>

          <button
            onClick={() => fileInputRef.current?.click()}
            disabled={isReadingResume}
            className="px-4 py-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-bold text-xs flex items-center gap-2 shadow-2xs cursor-pointer transition-colors disabled:opacity-50"
          >
            {isReadingResume ? (
              <Loader2 className="w-4 h-4 animate-spin text-[#FF7A00]" />
            ) : (
              <Upload className="w-4 h-4 text-[#FF7A00]" />
            )}
            <span>{isReadingResume ? 'Reading resume...' : 'Upload PDF Resume'}</span>
          </button>
          <input
            type="file"
            ref={fileInputRef}
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) void handleFileUpload(f);
            }}
            accept="application/pdf,.pdf"
            disabled={isReadingResume}
            className="hidden"
          />

          <button
            onClick={handleDownloadResumePDF}
            className="px-4 py-2.5 rounded-xl bg-gradient-to-r from-[#FF7A00] to-[#E06900] text-white font-bold text-xs flex items-center gap-1.5 shadow-md shadow-orange-500/20 hover:shadow-orange-500/35 cursor-pointer transition-all"
          >
            <Download className="w-4 h-4" />
            <span>Download Clean PDF</span>
          </button>
        </div>
      </div>

      {/* Status & Sign-in Banners */}
      {isReadingResume && (
        <div className="p-3.5 rounded-2xl bg-sky-50 border border-sky-200 text-sky-900 text-xs flex items-center gap-2">
          <Loader2 className="w-4 h-4 animate-spin text-[#0284C7] shrink-0" />
          <span className="font-semibold">Reading resume...</span>
        </div>
      )}

      {statusMessage && !isReadingResume && (
        <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span className="font-semibold">{statusMessage}</span>
          </div>
          <button
            type="button"
            onClick={() => setStatusMessage(null)}
            className="text-emerald-700 hover:underline font-bold text-[11px] cursor-pointer shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {signInPrompt && (
        <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <FileCheck className="w-4 h-4 text-amber-600 shrink-0" />
            <span className="font-semibold">{signInPrompt}</span>
          </div>
          <button
            type="button"
            onClick={() => setSignInPrompt(null)}
            className="text-amber-700 hover:underline font-bold text-[11px] cursor-pointer shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Error Banner */}
      {resumeError && (
        <div className="p-3.5 rounded-2xl bg-red-50 border border-red-200 text-red-800 text-xs flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
            <span>{resumeError}</span>
          </div>
          <button
            type="button"
            onClick={() => setResumeError(null)}
            className="text-red-700 hover:underline font-bold text-[11px] cursor-pointer shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Preset Starter Templates Picker */}
      <div className="bg-white p-3.5 rounded-2xl border border-slate-200/80 shadow-2xs flex items-center justify-between gap-3 flex-wrap">
        <span className="text-xs font-bold text-slate-600 flex items-center gap-1.5">
          <BookOpen className="w-3.5 h-3.5 text-[#FF7A00]" />
          <span>Load Industry Starter Template:</span>
        </span>
        <div className="flex items-center gap-2 flex-wrap">
          {RESUME_PRESETS.map((p) => (
            <button
              key={p.name}
              onClick={() => {
                setTargetRole(p.role);
                setResumeText(p.text);
                setAtsResult(null);
              }}
              className="px-3 py-1.5 rounded-xl bg-orange-50/70 hover:bg-orange-100/80 border border-orange-200 text-slate-800 text-xs font-semibold transition-colors cursor-pointer"
            >
              {p.name}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        
        {/* Left Column: Target Role and Resume Editor */}
        <div className="lg:col-span-7 space-y-4">
          <div className="bg-white p-5 rounded-3xl border border-slate-200/80 shadow-xs space-y-4">
            
            {/* Target Role & Optional Verified Opportunity Suitability Selector */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">
                  Target Job Role for Evaluation:
                </label>
                <input
                  type="text"
                  value={targetRole}
                  onChange={(e) => setTargetRole(e.target.value)}
                  placeholder="e.g. Frontend React Developer, Python Intern..."
                  className="w-full px-3.5 py-2.5 text-xs bg-slate-50 border border-slate-200 rounded-xl outline-hidden focus:border-[#FF7A00] focus:bg-white text-slate-800 font-semibold transition-all"
                />
              </div>

              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">
                  Evaluate Fit for a Verified Opening (Optional):
                </label>
                <select
                  value={selectedJobId}
                  onChange={(e) => {
                    const id = e.target.value;
                    setSelectedJobId(id);
                    const picked = jobs.find((j) => j.id === id);
                    if (picked) {
                      setTargetRole(`${picked.title} at ${picked.company}`);
                    }
                  }}
                  className="w-full px-3 py-2.5 text-xs bg-slate-50 border border-slate-200 rounded-xl outline-hidden focus:border-[#FF7A00] focus:bg-white text-slate-800 font-semibold transition-all cursor-pointer"
                >
                  <option value="">
                    {jobs.length > 0
                      ? 'General role review (or pick a live verified opening)'
                      : 'No live verified openings loaded right now'}
                  </option>
                  {jobs.slice(0, 30).map((j) => (
                    <option key={j.id} value={j.id}>
                      {j.title} — {j.company} ({j.location})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Drag and Drop Box */}
            <div
              onDragOver={(e) => { e.preventDefault(); setIsDragging(true); }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={handleDrop}
              onClick={() => !isReadingResume && fileInputRef.current?.click()}
              className={`p-4 rounded-2xl border-2 border-dashed transition-all text-center ${
                isReadingResume
                  ? 'border-sky-300 bg-sky-50/60 cursor-wait'
                  : isDragging
                  ? 'border-[#FF7A00] bg-orange-50/50 cursor-pointer'
                  : 'border-slate-200 bg-slate-50/50 hover:bg-slate-50 hover:border-slate-300 cursor-pointer'
              }`}
            >
              <div className="flex items-center justify-center gap-2 text-xs font-bold text-slate-700">
                {isReadingResume ? (
                  <Loader2 className="w-4 h-4 animate-spin text-[#0284C7]" />
                ) : (
                  <FileUp className="w-4 h-4 text-[#FF7A00]" />
                )}
                <span>
                  {isReadingResume
                    ? 'Reading resume...'
                    : savedResumeName
                    ? `Saved resume: ${savedResumeName}`
                    : statusMessage || 'Select or Drag & Drop your PDF Resume'}
                </span>
              </div>
              <p className="text-[10px] text-slate-500 mt-1">
                Upload a PDF (up to 5 MB). Text is extracted on your device.
              </p>
            </div>

            {/* Resume Text Area */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                  <FileText className="w-3.5 h-3.5 text-[#FF7A00]" />
                  <span>Resume Content (Text / Markdown):</span>
                </label>
                <span className="text-[11px] text-slate-400 font-mono">
                  {resumeText.length} characters
                </span>
              </div>
              <textarea
                value={resumeText}
                onChange={(e) => setResumeText(e.target.value)}
                rows={14}
                className="w-full p-4 text-xs font-mono bg-slate-50 border border-slate-200 rounded-2xl outline-hidden focus:border-[#FF7A00] focus:bg-white text-slate-800 leading-relaxed resize-y transition-all"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <span className="text-[11px] text-slate-400">
                Tip: Include measurable results (e.g. &quot;increased speed by 25%&quot;)
              </span>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleSaveResumeEdits}
                  disabled={isSavingResume || !resumeText.trim()}
                  className="px-4 py-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
                >
                  {isSavingResume ? <Loader2 className="w-3.5 h-3.5 animate-spin text-[#FF7A00]" /> : <Save className="w-3.5 h-3.5 text-[#0284C7]" />}
                  <span>{isSavingResume ? 'Saving...' : 'Save Resume'}</span>
                </button>

                <button
                  type="button"
                  onClick={handleRunATSCheck}
                  disabled={isAnalyzing || !resumeText.trim()}
                  className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-[#FF7A00] to-[#E06900] text-white text-xs font-bold shadow-md shadow-orange-500/20 hover:shadow-orange-500/35 transition-all flex items-center gap-2 cursor-pointer disabled:opacity-40"
                >
                  {isAnalyzing ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Analyzing Resume...</span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-4 h-4" />
                      <span>Analyze Resume &amp; Skills</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            {/* Resume Last Updated Footer */}
            <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
              <LastUpdatedBadge
                label="Resume"
                timestamp={user?.resumeUpdatedAt}
                emptyText="Not uploaded yet"
              />
            </div>

          </div>

          {/* AI Bullet Point Enhancer Card */}
          <div className="bg-white p-5 rounded-3xl border border-slate-200/80 shadow-xs space-y-3.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <div className="w-7 h-7 rounded-lg bg-orange-100 text-[#FF7A00] flex items-center justify-center">
                  <Wand2 className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-xs font-bold text-slate-900">AI Bullet Point Enhancer</h3>
                  <p className="text-[10px] text-slate-400">Turn simple job descriptions into quantified STAR action bullets</p>
                </div>
              </div>
            </div>

            <div className="flex gap-2">
              <input
                type="text"
                value={rawBullet}
                onChange={(e) => setRawBullet(e.target.value)}
                placeholder="e.g. Worked on the website frontend using React..."
                className="flex-1 px-3.5 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl outline-hidden focus:border-[#FF7A00] text-slate-800"
              />
              <button
                onClick={handleEnhanceBullet}
                disabled={isEnhancing || !rawBullet.trim()}
                className="px-4 py-2 rounded-xl bg-[#0284C7] hover:bg-sky-600 text-white font-bold text-xs transition-colors flex items-center gap-1.5 shrink-0 cursor-pointer disabled:opacity-40"
              >
                {isEnhancing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                <span>Enhance</span>
              </button>
            </div>

            {enhancedBullets.length > 0 && (
              <div className="space-y-2 pt-1 animate-in fade-in">
                <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
                  Optimized Impact Bullets:
                </span>
                {enhancedBullets.map((bullet, idx) => (
                  <div key={idx} className="p-3 bg-slate-50 rounded-xl border border-slate-200/80 text-xs text-slate-800 flex items-start justify-between gap-3 group">
                    <p className="leading-relaxed flex-1">
                      <strong className="text-[#FF7A00]">Option {idx + 1}:</strong> {bullet}
                    </p>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        onClick={() => handleCopyBullet(bullet, idx)}
                        className="p-1.5 rounded-lg hover:bg-white text-slate-500 hover:text-slate-800 transition-colors"
                        title="Copy to clipboard"
                      >
                        {copiedIndex === idx ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                      </button>
                      <button
                        onClick={() => handleInsertBulletToResume(bullet)}
                        className="px-2 py-1 rounded-lg bg-orange-100 hover:bg-orange-200 text-[#FF7A00] font-bold text-[10px] transition-colors"
                      >
                        + Insert
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Right Column: ATS Review Results */}
        <div className="lg:col-span-5 space-y-4">
          {atsResult ? (
            <div className="bg-white p-5 sm:p-6 rounded-3xl border border-slate-200/80 shadow-xs space-y-5 animate-in fade-in">
              
              {/* ATS Score Gauge */}
              <div className="bg-gradient-to-br from-orange-50 via-amber-50/60 to-white p-4.5 rounded-2xl border border-orange-200/80 flex items-center justify-between gap-4">
                <div>
                  <div className="text-[10px] font-bold text-[#FF7A00] uppercase tracking-wider">
                    Overall ATS Compatibility Score
                  </div>
                  <h3 className="text-sm font-black text-slate-900 mt-0.5">
                    {atsResult.overallVerdict}
                  </h3>
                  <div className="flex items-center gap-3 text-xs text-slate-500 mt-2">
                    <span>Format: <strong className="text-slate-800">{atsResult.formattingScore}%</strong></span>
                    <span>•</span>
                    <span>Content: <strong className="text-slate-800">{atsResult.contentScore}%</strong></span>
                  </div>
                </div>

                <div className="relative w-18 h-18 shrink-0 flex items-center justify-center">
                  <svg className="w-full h-full -rotate-90" viewBox="0 0 36 36">
                    <path
                      className="text-slate-200"
                      strokeWidth="3.5"
                      stroke="currentColor"
                      fill="none"
                      d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831"
                    />
                    <path
                      className={atsResult.atsScore >= 80 ? 'text-emerald-500' : atsResult.atsScore >= 65 ? 'text-[#FF7A00]' : 'text-red-500'}
                      strokeDasharray={`${atsResult.atsScore}, 100`}
                      strokeWidth="3.5"
                      strokeLinecap="round"
                      stroke="currentColor"
                      fill="none"
                      d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831"
                    />
                  </svg>
                  <span className="absolute text-base font-black text-slate-900">
                    {atsResult.atsScore}%
                  </span>
                </div>
              </div>

              {/* Job Suitability Evaluation Card (when a verified opening is selected) */}
              {atsResult.jobSuitability && (
                <div className={`p-4 rounded-2xl border space-y-2.5 ${
                  atsResult.jobSuitability.verdict === 'Suitable'
                    ? 'bg-emerald-50/70 border-emerald-200'
                    : atsResult.jobSuitability.verdict === 'Partially Suitable'
                    ? 'bg-amber-50/70 border-amber-200'
                    : 'bg-red-50/70 border-red-200'
                }`}>
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block">
                        Selected Job Suitability Verdict
                      </span>
                      <span className={`text-sm font-black ${
                        atsResult.jobSuitability.verdict === 'Suitable'
                          ? 'text-emerald-700'
                          : atsResult.jobSuitability.verdict === 'Partially Suitable'
                          ? 'text-amber-800'
                          : 'text-red-700'
                      }`}>
                        {atsResult.jobSuitability.verdict}
                      </span>
                    </div>
                    <span className="px-2.5 py-1 rounded-xl bg-white border border-slate-200 text-xs font-black text-slate-900">
                      {atsResult.jobSuitability.matchScore}% Fit
                    </span>
                  </div>
                  <p className="text-xs text-slate-700 leading-relaxed">
                    {atsResult.jobSuitability.whySuitableOrNot}
                  </p>
                  {atsResult.jobSuitability.skillsToImprove?.length > 0 && (
                    <div className="pt-1">
                      <span className="text-[10px] font-bold text-slate-600 uppercase block mb-1">
                        Skills to Build for Better Eligibility:
                      </span>
                      <div className="flex flex-wrap gap-1.5">
                        {atsResult.jobSuitability.skillsToImprove.map((sk, i) => (
                          <span key={i} className="text-[11px] bg-white border border-slate-200 text-slate-800 px-2 py-0.5 rounded-md font-semibold">
                            {sk}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Suggested Professional Headline */}
              {atsResult.rewrittenHeadline && (
                <div className="bg-sky-50/70 p-3.5 rounded-2xl border border-sky-200">
                  <span className="text-[10px] font-bold text-[#0284C7] uppercase tracking-wider block">
                    Recommended Resume Headline
                  </span>
                  <p className="text-xs font-bold text-slate-800 mt-1">
                    &quot;{atsResult.rewrittenHeadline}&quot;
                  </p>
                </div>
              )}

              {/* Technical, Soft & Weak Skills Breakdown */}
              {(atsResult.technicalSkills?.length || atsResult.softSkills?.length || atsResult.weakSkills?.length) ? (
                <div className="space-y-2.5">
                  {atsResult.technicalSkills && atsResult.technicalSkills.length > 0 && (
                    <div>
                      <span className="text-[11px] font-bold text-slate-700 block mb-1">Technical Skills Extracted:</span>
                      <div className="flex flex-wrap gap-1.5">
                        {atsResult.technicalSkills.slice(0, 16).map((sk, i) => (
                          <span key={i} className="text-[11px] bg-sky-50 text-sky-900 border border-sky-200 px-2 py-0.5 rounded-md font-medium">
                            {sk}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                  {atsResult.softSkills && atsResult.softSkills.length > 0 && (
                    <div>
                      <span className="text-[11px] font-bold text-slate-700 block mb-1">Soft Skills Extracted:</span>
                      <div className="flex flex-wrap gap-1.5">
                        {atsResult.softSkills.slice(0, 10).map((sk, i) => (
                          <span key={i} className="text-[11px] bg-emerald-50 text-emerald-900 border border-emerald-200 px-2 py-0.5 rounded-md font-medium">
                            {sk}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                  {atsResult.weakSkills && atsResult.weakSkills.length > 0 && (
                    <div>
                      <span className="text-[11px] font-bold text-slate-700 block mb-1">Weak / Under-Evidenced Skills:</span>
                      <div className="flex flex-wrap gap-1.5">
                        {atsResult.weakSkills.slice(0, 8).map((sk, i) => (
                          <span key={i} className="text-[11px] bg-orange-50 text-orange-900 border border-orange-200 px-2 py-0.5 rounded-md font-medium">
                            {sk}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              ) : null}

              {/* Missing Keywords (Click to 1-Tap Add to Resume & Profile) */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                    <AlertCircle className="w-3.5 h-3.5 text-amber-500" />
                    <span>Crucial Missing Keywords for this Role:</span>
                  </h4>
                  <span className="text-[10px] text-slate-400">Tap to add</span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {atsResult.missingKeywords.map((kw, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => handleAddKeywordToResume(kw)}
                      className="text-[11px] bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 px-2.5 py-1 rounded-lg font-medium transition-colors flex items-center gap-1 cursor-pointer"
                      title="Click to add to resume text"
                    >
                      <PlusCircle className="w-3 h-3 text-amber-600" />
                      <span>{kw}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Key Strengths */}
              <div className="space-y-2">
                <h4 className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                  <span>Resume Strengths:</span>
                </h4>
                <ul className="space-y-1.5 text-xs text-slate-600">
                  {atsResult.strengths.map((s, idx) => (
                    <li key={idx} className="flex items-start gap-2 bg-emerald-50/40 p-2 rounded-xl border border-emerald-100">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 mt-1.5 shrink-0" />
                      <span>{s}</span>
                    </li>
                  ))}
                </ul>
              </div>

              {/* Recommended Improvements */}
              <div className="space-y-2">
                <h4 className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-[#FF7A00]" />
                  <span>Actionable Fixes:</span>
                </h4>
                <ul className="space-y-1.5 text-xs text-slate-600">
                  {atsResult.improvements.map((imp, idx) => (
                    <li key={idx} className="flex items-start gap-2 bg-slate-50 p-2 rounded-xl border border-slate-100">
                      <span className="text-[#FF7A00] font-bold text-[11px]">#{idx + 1}</span>
                      <span>{imp}</span>
                    </li>
                  ))}
                </ul>
              </div>

              {/* Structured Resume Extraction: Education, Skills, Projects & Experience */}
              {atsResult.extractedProfile && (
                <div className="space-y-3 pt-2 border-t border-slate-100">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                      <FileCheck className="w-3.5 h-3.5 text-[#0284C7]" />
                      <span>Extracted Resume Details:</span>
                    </h4>
                    <button
                      type="button"
                      onClick={handleSyncExtractedToProfile}
                      className="px-2.5 py-1 rounded-lg bg-sky-50 hover:bg-sky-100 text-[#0284C7] border border-sky-200 text-[11px] font-bold cursor-pointer transition-colors"
                    >
                      Sync to My Profile
                    </button>
                  </div>

                  {profileSyncedNotice && (
                    <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] font-semibold flex items-center gap-1.5">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                      <span>{profileSyncedNotice}</span>
                    </div>
                  )}

                  <div className="grid grid-cols-1 gap-2.5 text-xs">
                    {atsResult.extractedProfile.education && atsResult.extractedProfile.education.length > 0 && (
                      <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80 space-y-1">
                        <div className="text-[11px] font-bold text-slate-700 flex items-center gap-1.5">
                          <GraduationCap className="w-3.5 h-3.5 text-[#0284C7]" />
                          <span>Education</span>
                        </div>
                        <ul className="space-y-0.5 text-[11px] text-slate-600">
                          {atsResult.extractedProfile.education.map((ed, i) => (
                            <li key={i}>• {ed}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {atsResult.extractedProfile.skills && atsResult.extractedProfile.skills.length > 0 && (
                      <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80 space-y-1.5">
                        <div className="text-[11px] font-bold text-slate-700">
                          Detected Skills ({atsResult.extractedProfile.skills.length})
                        </div>
                        <div className="flex flex-wrap gap-1">
                          {atsResult.extractedProfile.skills.slice(0, 18).map((sk, i) => (
                            <span key={i} className="text-[10px] bg-white border border-slate-200 text-slate-700 px-2 py-0.5 rounded-md font-medium">
                              {sk}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}

                    {atsResult.extractedProfile.projects && atsResult.extractedProfile.projects.length > 0 && (
                      <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80 space-y-1.5">
                        <div className="text-[11px] font-bold text-slate-700 flex items-center gap-1.5">
                          <FolderGit2 className="w-3.5 h-3.5 text-[#FF7A00]" />
                          <span>Projects ({atsResult.extractedProfile.projects.length})</span>
                        </div>
                        <div className="space-y-1.5">
                          {atsResult.extractedProfile.projects.slice(0, 4).map((proj, i) => (
                            <div key={i} className="text-[11px] text-slate-600">
                              <span className="font-bold text-slate-800">{proj.title}</span>
                              {proj.summary && <span className="block text-[10px] text-slate-500">{proj.summary}</span>}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {atsResult.extractedProfile.experience && atsResult.extractedProfile.experience.length > 0 && (
                      <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80 space-y-1">
                        <div className="text-[11px] font-bold text-slate-700 flex items-center gap-1.5">
                          <Briefcase className="w-3.5 h-3.5 text-emerald-600" />
                          <span>Experience</span>
                        </div>
                        <ul className="space-y-0.5 text-[11px] text-slate-600">
                          {atsResult.extractedProfile.experience.map((exp, i) => (
                            <li key={i}>• {exp}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Dynamically Matched Recommended Courses to Bridge Missing Skills */}
              <div className="space-y-2 pt-2 border-t border-slate-100">
                <h4 className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                  <BookOpen className="w-3.5 h-3.5 text-[#FF7A00]" />
                  <span>Recommended Courses to Bridge Missing Skills:</span>
                </h4>
                <div className="space-y-2">
                  {(() => {
                    const gapSuggestions = suggestResourcesForMissingSkills(atsResult.missingKeywords || [], targetRole);
                    const matchedCourses = gapSuggestions
                      .map((s) => courses.find((c) => c.id === s.courseId))
                      .filter(Boolean);
                    const displayCourses = matchedCourses.length > 0 ? matchedCourses.slice(0, 3) : courses.slice(0, 2);

                    return displayCourses.map((crs: any) => (
                      <button
                        key={crs.id}
                        type="button"
                        onClick={() => {
                          setSelectedCourseForPlayer(crs);
                          setActiveTab('course-player');
                        }}
                        className="w-full text-left p-2.5 rounded-xl bg-orange-50/70 hover:bg-orange-100/70 border border-orange-200/80 flex items-center justify-between gap-2 text-xs transition-colors cursor-pointer"
                      >
                        <div className="min-w-0">
                          <p className="font-bold text-slate-800 truncate">{crs.title}</p>
                          <p className="text-[10px] text-slate-500">{crs.modules.length} Modules • Certified</p>
                        </div>
                        <span className="text-[10px] font-bold text-[#FF7A00] bg-white px-2 py-0.5 rounded-md border border-orange-200 shrink-0">
                          Start →
                        </span>
                      </button>
                    ));
                  })()}
                </div>
              </div>

            </div>
          ) : (
            <div className="bg-white p-8 rounded-3xl border border-slate-200 text-center space-y-3">
              <div className="w-14 h-14 rounded-2xl bg-orange-50 text-[#FF7A00] flex items-center justify-center mx-auto">
                <Sparkles className="w-7 h-7" />
              </div>
              <h3 className="text-sm font-bold text-slate-800">
                Ready for Smart Resume Analysis
              </h3>
              <p className="text-xs text-slate-500 leading-relaxed max-w-xs mx-auto">
                Upload a PDF resume or paste your text, then click &quot;Analyze Resume &amp; Skills&quot; to extract education, skills, projects, experience, missing keywords, and improvement tips.
              </p>
            </div>
          )}
        </div>

      </div>

    </div>
  );
};
