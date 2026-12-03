import React, { useState, useEffect, Suspense, lazy } from 'react';
import { Bot, Smartphone, Monitor, ShieldAlert, X, Loader2 } from 'lucide-react';
import { AppProvider, useApp } from './context/AppContext';
import { Navbar } from './components/common/Navbar';
import { Sidebar } from './components/common/Sidebar';
import { BottomNav } from './components/common/BottomNav';
import { JobDetailModal } from './components/jobs/JobDetailModal';
import { SettingsModal } from './components/settings/SettingsModal';
import { LoginScreen } from './components/auth/LoginScreen';
import { ErrorBoundary } from './components/common/ErrorBoundary';

const HomeDashboard = lazy(() => import('./components/home/HomeDashboard').then((m) => ({ default: m.HomeDashboard })));
const ExperiencedDashboard = lazy(() => import('./components/experienced/ExperiencedDashboard').then((m) => ({ default: m.ExperiencedDashboard })));
const LearnSection = lazy(() => import('./components/learn/LearnSection').then((m) => ({ default: m.LearnSection })));
const OpportunitiesSection = lazy(() => import('./components/opportunities/OpportunitiesSection').then((m) => ({ default: m.OpportunitiesSection })));
const AIAssistantSection = lazy(() => import('./components/assistant/AIAssistantSection').then((m) => ({ default: m.AIAssistantSection })));
const ProfilePage = lazy(() => import('./components/profile/ProfilePage').then((m) => ({ default: m.ProfilePage })));
const AdminDashboard = lazy(() => import('./components/admin/AdminDashboard').then((m) => ({ default: m.AdminDashboard })));
const RecruiterPortal = lazy(() => import('./components/recruiter/RecruiterPortal').then((m) => ({ default: m.RecruiterPortal })));
const CollegePortal = lazy(() => import('./components/college/CollegePortal').then((m) => ({ default: m.CollegePortal })));
const AdminLoginScreen = lazy(() => import('./components/auth/AdminLoginScreen').then((m) => ({ default: m.AdminLoginScreen })));
const StudentModeHub = lazy(() => import('./components/student-mode/StudentModeHub').then((m) => ({ default: m.StudentModeHub })));
const CareerGuidanceHub = lazy(() => import('./components/career-guidance/CareerGuidanceHub').then((m) => ({ default: m.CareerGuidanceHub })));

const RouteFallback: React.FC = () => (
  <div className="flex flex-col items-center justify-center py-20 gap-3 text-slate-500">
    <Loader2 className="w-7 h-7 animate-spin text-[#FF7A00]" />
    <span className="text-xs font-medium">Loading YuvaMitraa module...</span>
  </div>
);

const MainScreenContent: React.FC = () => {
  const { activeTab, isAdmin, user } = useApp();

  const renderSection = () => {
    if (activeTab === 'experienced' || (activeTab === 'home' && user.role === 'experienced')) {
      return <ExperiencedDashboard />;
    }
    if (activeTab === 'home') {
      return <HomeDashboard />;
    }
    if (activeTab === 'student-mode') {
      return <StudentModeHub />;
    }
    if (activeTab === 'career-guidance') {
      return <CareerGuidanceHub />;
    }
    if (activeTab === 'learn' || activeTab === 'courses' || activeTab === 'course-player' || activeTab === 'certificates') {
      const sub = activeTab === 'certificates' ? 'certificates' : (activeTab === 'course-player' ? 'player' : 'catalog');
      return <LearnSection key="learn" initialSubTab={sub} />;
    }
    if (activeTab === 'opportunities' || activeTab === 'jobs' || activeTab === 'schemes' || activeTab === 'applications') {
      const sub = activeTab === 'schemes' ? 'schemes' : (activeTab === 'applications' ? 'applications' : 'jobs');
      return <OpportunitiesSection key="opp" initialSubTab={sub} />;
    }
    if (activeTab === 'ai-assistant' || activeTab === 'assistant' || activeTab === 'resume' || activeTab === 'interview' || activeTab === 'roadmap' || activeTab === 'guidance' || activeTab === 'learning') {
      const sub = activeTab === 'resume' ? 'resume' : (activeTab === 'interview' ? 'interview' : (activeTab === 'roadmap' ? 'roadmap' : (activeTab === 'guidance' ? 'guidance' : (activeTab === 'learning' ? 'learning' : 'chat'))));
      return <AIAssistantSection key="ai" initialSubTab={sub} />;
    }
    if (activeTab === 'profile') {
      return <ProfilePage />;
    }
    if (activeTab === 'admin') {
      return isAdmin ? <AdminDashboard /> : (user.role === 'experienced' ? <ExperiencedDashboard /> : <HomeDashboard />);
    }
    if (activeTab === 'recruiter') {
      return <RecruiterPortal />;
    }
    if (activeTab === 'college') {
      return <CollegePortal />;
    }
    return <HomeDashboard />;
  };

  return (
    <ErrorBoundary fallbackTitle="This section encountered an issue">
      <Suspense fallback={<RouteFallback />}>{renderSection()}</Suspense>
    </ErrorBoundary>
  );
};

const AppContent: React.FC = () => {
  const { isAuthenticated, isHydratingUserSession, isAdmin, user, viewportMode, setViewportMode, setActiveTab } = useApp();
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [pathname, setPathname] = useState<string>(() =>
    typeof window !== 'undefined' ? window.location.pathname : '/'
  );
  const [unauthorizedNotice, setUnauthorizedNotice] = useState<string | null>(null);

  useEffect(() => {
    const syncPath = () => {
      setPathname(window.location.pathname);
    };
    window.addEventListener('popstate', syncPath);
    return () => window.removeEventListener('popstate', syncPath);
  }, []);

  // Preload core navigation chunks in background once signed in for zero-spinner tab switching
  useEffect(() => {
    if (!isAuthenticated) return;
    const timer = setTimeout(() => {
      import('./components/opportunities/OpportunitiesSection').catch(() => {});
      import('./components/learn/LearnSection').catch(() => {});
      import('./components/assistant/AIAssistantSection').catch(() => {});
      import('./components/student-mode/StudentModeHub').catch(() => {});
      import('./components/career-guidance/CareerGuidanceHub').catch(() => {});
      import('./components/profile/ProfilePage').catch(() => {});
    }, 450);
    return () => clearTimeout(timer);
  }, [isAuthenticated]);

  const isHiddenAdminLogin = pathname === '/admin-login';
  const isAdminWildcardRoute = pathname.startsWith('/admin') && pathname !== '/admin-login';

  // Block any non-admin or unauthenticated user from opening /admin-* routes
  useEffect(() => {
    if (isAdminWildcardRoute && (!isAuthenticated || !isAdmin)) {
      window.history.replaceState({}, '', '/');
      setPathname('/');
      setUnauthorizedNotice('Unauthorized access: Admin routes are restricted to verified administrators.');
    }
  }, [isAdminWildcardRoute, isAuthenticated, isAdmin]);

  // Hidden /admin-login route (not linked from any screen)
  if (isHiddenAdminLogin) {
    if (isAuthenticated && isAdmin) {
      if (typeof window !== 'undefined' && window.location.pathname !== '/admin') {
        window.history.replaceState({}, '', '/admin');
        setPathname('/admin');
      }
    } else {
      return (
        <Suspense fallback={<RouteFallback />}>
          <AdminLoginScreen />
        </Suspense>
      );
    }
  }

  // Block /admin-* routes immediately if user does not hold verified admin claim
  if (isAdminWildcardRoute && (!isAuthenticated || !isAdmin)) {
    return <LoginScreen />;
  }

  // Show a dedicated loading screen until the authenticated user's UID-scoped data has finished loading
  if (isHydratingUserSession) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] dark:bg-[#0F172A] flex flex-col items-center justify-center p-6 font-['Poppins',sans-serif]">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl px-8 py-10 shadow-xl flex flex-col items-center gap-4 max-w-sm w-full text-center">
          <div className="w-12 h-12 rounded-2xl bg-orange-50 dark:bg-orange-950/50 border border-orange-200 dark:border-orange-900 flex items-center justify-center">
            <Loader2 className="w-6 h-6 animate-spin text-[#FF7A00]" />
          </div>
          <div className="space-y-1">
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              Loading Your YuvaMitraa Account
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Syncing your personal profile, certificates, courses, and internship applications...
            </p>
          </div>
        </div>
      </div>
    );
  }

  // If not authenticated, display public login screen
  if (!isAuthenticated) {
    return (
      <>
        {unauthorizedNotice && (
          <div className="fixed top-4 left-1/2 -translate-x-1/2 z-50 max-w-md w-[92%] p-3.5 rounded-2xl bg-rose-950/95 border border-rose-600 text-rose-100 text-xs shadow-2xl flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-rose-400 shrink-0" />
              <span>{unauthorizedNotice}</span>
            </div>
            <button onClick={() => setUnauthorizedNotice(null)} className="text-rose-300 hover:text-white cursor-pointer">
              <X className="w-4 h-4" />
            </button>
          </div>
        )}
        <LoginScreen />
      </>
    );
  }

  const sessionWorkspaceKey = user.id || 'anon';

  // MOBILE SCREEN VIEWPORT: Fixed smartphone frame
  if (viewportMode === 'mobile') {
    return (
      <div key={sessionWorkspaceKey} className="min-h-screen bg-slate-900 text-slate-900 dark:text-slate-100 flex flex-col items-center justify-start sm:justify-center p-1 sm:p-6 font-['Poppins',sans-serif]">
        
        {/* Viewport Control Bar */}
        <div className="w-full max-w-sm mb-3 flex items-center justify-between bg-slate-800/90 backdrop-blur-md px-4 py-2 rounded-2xl border border-slate-700 text-xs text-white shadow-lg">
          <span className="font-semibold text-slate-300">View Mode:</span>
          <div className="flex items-center gap-1.5 bg-slate-900 p-1 rounded-xl">
            <button
              onClick={() => setViewportMode('desktop')}
              className="flex items-center gap-1.5 px-3 py-1 rounded-lg text-slate-400 hover:text-white transition-all cursor-pointer"
            >
              <Monitor className="w-3.5 h-3.5" />
              <span>Desktop</span>
            </button>
            <button
              onClick={() => setViewportMode('mobile')}
              className="flex items-center gap-1.5 px-3 py-1 rounded-lg bg-[#FF7A00] text-white font-bold transition-all cursor-pointer shadow-xs"
            >
              <Smartphone className="w-3.5 h-3.5" />
              <span>Mobile Phone</span>
            </button>
          </div>
        </div>

        {/* Smartphone Frame */}
        <div className="w-full max-w-[400px] h-[844px] bg-slate-950 rounded-[46px] p-2.5 shadow-2xl ring-8 ring-slate-800/90 border-4 border-slate-700 flex flex-col relative overflow-hidden">
          
          {/* Status Bar */}
          <div className="text-white px-5 pt-2 pb-1 flex items-center justify-between text-[11px] font-semibold tracking-wider flex-shrink-0">
            <span>9:41</span>
            <div className="w-24 h-4 bg-black rounded-full flex items-center justify-center gap-1.5">
              <div className="w-2 h-2 rounded-full bg-slate-800"></div>
              <div className="w-2.5 h-2.5 rounded-full bg-slate-900 border border-slate-700"></div>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="text-[10px]">5G</span>
              <div className="w-4 h-2 rounded-xs border border-white/80 p-0.5 flex items-center">
                <div className="h-full w-full bg-white rounded-[1px]"></div>
              </div>
            </div>
          </div>

          {/* Phone Inner Display Viewport */}
          <div className="flex-1 bg-[#F8FAFC] dark:bg-[#0F172A] rounded-[36px] overflow-hidden flex flex-col relative">
            
            {/* Fixed Navbar */}
            <div className="flex-shrink-0">
              <Navbar onOpenSettings={() => setIsSettingsOpen(true)} />
            </div>

            {/* Scrollable Content inside Mobile Screen */}
            <main className="flex-1 overflow-y-auto p-3.5 pb-24">
              <MainScreenContent />
            </main>

            {/* Mobile Bottom Navigation */}
            <BottomNav onOpenAssistant={() => setActiveTab('ai-assistant')} />
          </div>

          {/* Bottom Home Indicator Bar */}
          <div className="w-32 h-1 bg-white/40 rounded-full mx-auto my-1 flex-shrink-0"></div>
        </div>

        {/* Global Modals */}
        <JobDetailModal />
        <SettingsModal isOpen={isSettingsOpen} onClose={() => setIsSettingsOpen(false)} />
      </div>
    );
  }

  // DESKTOP RESPONSIVE VIEWPORT: Full expansive desktop layout
  return (
    <div key={sessionWorkspaceKey} className="min-h-screen bg-[#F8FAFC] dark:bg-[#0F172A] flex flex-col font-['Poppins',sans-serif] transition-colors">
      
      {/* Top Navigation Bar with Viewport Switcher */}
      <Navbar onOpenSettings={() => setIsSettingsOpen(true)} />

      {/* Body with Desktop Left Sidebar + Main Content */}
      <div className="flex-1 flex max-w-7xl w-full mx-auto">
        <Sidebar />

        <main className="flex-1 p-4 sm:p-6 lg:p-8 min-w-0 pb-24 lg:pb-12">
          <MainScreenContent />
        </main>
      </div>

      {/* Floating AI Study Assistant Quick-Launcher */}
      <button
        onClick={() => setActiveTab('ai-assistant')}
        className="fixed bottom-20 lg:bottom-6 right-5 z-40 flex items-center gap-2.5 px-4 py-3 rounded-full bg-gradient-to-r from-[#FF7A00] to-[#E06900] text-white font-bold text-xs shadow-xl shadow-orange-500/30 hover:scale-105 active:scale-95 transition-all cursor-pointer group"
        title="Open AI Career Assistant"
      >
        <div className="w-6 h-6 rounded-full bg-white/20 flex items-center justify-center">
          <Bot className="w-4 h-4" />
        </div>
        <span className="hidden sm:inline">AI Career Assistant</span>
        <span className="sm:hidden">AI Mentor</span>
      </button>

      {/* Global Modals */}
      <JobDetailModal />
      <SettingsModal
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
      />

      {/* Mobile Bottom Tab Navigation */}
      <BottomNav onOpenAssistant={() => setActiveTab('ai-assistant')} />

    </div>
  );
};

export default function App() {
  return (
    <ErrorBoundary fallbackTitle="YuvaMitraa encountered an unexpected error">
      <AppProvider>
        <AppContent />
      </AppProvider>
    </ErrorBoundary>
  );
}
