import express, { Request, Response } from 'express';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import crypto from 'crypto';
import nodemailer from 'nodemailer';
import { initializeApp as initFirebaseAdminApp, getApps as getFirebaseAdminApps, cert } from 'firebase-admin/app';
import { getAuth as getFirebaseAdminAuth } from 'firebase-admin/auth';
import { GoogleGenAI, Type, ThinkingLevel } from '@google/genai';
import { SyncEngine } from './src/services/dataIntegration/SyncEngine';
import { parseCompensationAmount } from './src/services/dataIntegration/textUtils';
import { matchJobWithStudentProfile } from './src/utils/opportunityFilter';
import { InternshipListing, JobListing, Job } from './src/types/index';
import {
  jobToCandidate,
  rankInternshipsForStudent,
  UnifiedInternshipCandidate,
} from './src/services/matchingEngine';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const AUTHORIZED_ADMIN_EMAIL = 'sanjivsanju017@gmail.com';
let cfgProjectId = '';
try {
  const cfgPath = path.resolve(__dirname, 'firebase-applet-config.json');
  if (fs.existsSync(cfgPath)) {
    const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf-8'));
    if (cfg.projectId) cfgProjectId = cfg.projectId;
  }
} catch {
  // fallback to default project id
}
const firebaseProjectId =
  cfgProjectId ||
  process.env.FIREBASE_PROJECT_ID ||
  process.env.VITE_FIREBASE_PROJECT_ID ||
  'euphoric-blueprint-f7cdj';
const allowedProjectIds = Array.from(
  new Set([
    cfgProjectId,
    firebaseProjectId,
    process.env.FIREBASE_PROJECT_ID,
    process.env.VITE_FIREBASE_PROJECT_ID,
  ].filter(Boolean) as string[])
);

const hasExplicitAdminCreds = Boolean(
  process.env.FIREBASE_SERVICE_ACCOUNT_JSON || process.env.FIREBASE_SERVICE_ACCOUNT_KEY
);
let adminSdkCredentialMissing = !hasExplicitAdminCreds;

try {
  if (getFirebaseAdminApps().length === 0) {
    const serviceAccountRaw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON || process.env.FIREBASE_SERVICE_ACCOUNT_KEY;
    if (serviceAccountRaw) {
      initFirebaseAdminApp({
        credential: cert(JSON.parse(serviceAccountRaw)),
        projectId: firebaseProjectId,
      });
    } else {
      initFirebaseAdminApp({
        projectId: firebaseProjectId,
      });
    }
  }
} catch (adminInitErr: any) {
  adminSdkCredentialMissing = true;
  console.warn('[FirebaseAdmin] Initialization notice:', adminInitErr?.message || adminInitErr);
}

let cachedGoogleCerts: { certs: Record<string, string>; expiresAt: number } | null = null;
let inflightCertsPromise: Promise<Record<string, string>> | null = null;

async function getGooglePublicCerts(forceRefresh: boolean = false): Promise<Record<string, string>> {
  if (!forceRefresh && cachedGoogleCerts && Date.now() < cachedGoogleCerts.expiresAt) {
    return cachedGoogleCerts.certs;
  }
  if (!forceRefresh && inflightCertsPromise) {
    return inflightCertsPromise;
  }
  inflightCertsPromise = (async () => {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 4000);
    try {
      const resp = await fetch('https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com', {
        signal: controller.signal,
      });
      if (!resp.ok) {
        throw new Error('Failed to fetch Firebase public certificates.');
      }
      const cacheControl = resp.headers.get('cache-control') || '';
      const maxAgeMatch = cacheControl.match(/max-age=(\d+)/);
      const maxAgeMs = maxAgeMatch ? Number(maxAgeMatch[1]) * 1000 : 3600 * 1000;
      const certs = (await resp.json()) as Record<string, string>;
      cachedGoogleCerts = { certs, expiresAt: Date.now() + maxAgeMs };
      return certs;
    } finally {
      clearTimeout(timeoutId);
      inflightCertsPromise = null;
    }
  })();
  return inflightCertsPromise;
}

// Pre-warm Google public certificates asynchronously so first Firebase login verifies in <1ms
getGooglePublicCerts().catch(() => {});

async function verifyFirebaseIdToken(idToken: string): Promise<Record<string, any>> {
  if (!idToken || typeof idToken !== 'string') {
    throw new Error('Missing Firebase ID token.');
  }
  if (!adminSdkCredentialMissing) {
    try {
      return await getFirebaseAdminAuth().verifyIdToken(idToken);
    } catch (adminErr: any) {
      const code = adminErr?.code || '';
      const msg = String(adminErr?.message || '');
      const isCredentialOrConfigErr =
        code === 'app/no-credential' ||
        msg.includes('Could not load the default credentials') ||
        msg.includes('Failed to determine project ID') ||
        msg.includes('ENOTFOUND') ||
        msg.includes('metadata');
      if (!isCredentialOrConfigErr && code.startsWith('auth/')) {
        throw adminErr;
      }
      if (isCredentialOrConfigErr) {
        adminSdkCredentialMissing = true;
      }
    }
  }

  const parts = idToken.split('.');
  if (parts.length !== 3) {
    throw new Error('Invalid Firebase ID token format.');
  }
  const [headerB64, payloadB64, sigB64] = parts;
  const header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8'));
  const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
  if (header.alg !== 'RS256' || !header.kid) {
    throw new Error('Invalid Firebase token header.');
  }
  let certs = await getGooglePublicCerts(false);
  let cert = certs[header.kid];
  if (!cert) {
    certs = await getGooglePublicCerts(true);
    cert = certs[header.kid];
  }
  if (!cert) {
    throw new Error('Firebase token signing key not recognized.');
  }
  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();
  const isValidSig = verifier.verify(cert, Buffer.from(sigB64, 'base64url'));
  if (!isValidSig) {
    throw new Error('Invalid Firebase ID token signature.');
  }
  const nowSec = Math.floor(Date.now() / 1000);
  if (!allowedProjectIds.includes(payload.aud)) {
    throw new Error('Firebase token audience mismatch.');
  }
  const expectedIssuers = allowedProjectIds.map(id => `https://securetoken.google.com/${id}`);
  if (!expectedIssuers.includes(payload.iss)) {
    throw new Error('Firebase token issuer mismatch.');
  }
  if (!payload.sub || typeof payload.sub !== 'string') {
    throw new Error('Firebase token subject missing.');
  }
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec - 60) {
    throw new Error('Firebase ID token has expired.');
  }
  return { ...payload, uid: payload.sub };
}

// Initialize Automatic Data Integration Sync Engine (6-hour refresh cycle by default)
const syncIntervalHours = Number(process.env.SYNC_INTERVAL || process.env.SYNC_INTERVAL_HOURS) || 6;
const syncEngine = SyncEngine.getInstance();
try {
  syncEngine.startScheduledSync(syncIntervalHours);
} catch (syncInitErr: any) {
  console.warn(`[SyncEngine] Non-blocking startup notice: ${syncInitErr.message}`);
}

const app = express();
// AI Studio dev environment requires the application to run on port 3000
const port = 3000;
const host = '0.0.0.0';

app.use(express.json({ limit: '15mb' }));
app.use(express.urlencoded({ extended: true, limit: '15mb' }));

// Health Check Endpoint
app.get('/api/health', (_req: Request, res: Response) => {
  res.json({ status: 'ok', uptime: process.uptime(), timestamp: new Date().toISOString() });
});

// ==========================================
// SECURITY & AUTHENTICATION INFRASTRUCTURE
// ==========================================

// Password Hashing with Salt using PBKDF2 (10,000 rounds)
function hashPassword(password: string, salt?: string): { hash: string; salt: string } {
  const generatedSalt = salt || crypto.randomBytes(16).toString('hex');
  const hash = crypto.pbkdf2Sync(password, generatedSalt, 10000, 64, 'sha512').toString('hex');
  return { hash, salt: generatedSalt };
}

function verifyPassword(password: string, hash: string, salt: string): boolean {
  const checkHash = crypto.pbkdf2Sync(password, salt, 10000, 64, 'sha512').toString('hex');
  return checkHash === hash;
}

function generateSessionToken(): string {
  return crypto.randomBytes(32).toString('hex');
}

function generateOTP(): string {
  return crypto.randomInt(100000, 1000000).toString();
}

function hashOtp(otp: string): string {
  return crypto.createHash('sha256').update(String(otp).trim() + '::ym_otp_salt::').digest('hex');
}

// Secure Email Delivery Provider
function isEmailConfigured(): boolean {
  return Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);
}

function isSmsConfigured(): boolean {
  return Boolean(
    (process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN && process.env.TWILIO_PHONE_NUMBER) ||
    (process.env.MSG91_AUTH_KEY && process.env.MSG91_TEMPLATE_ID)
  );
}

async function sendEmailOtp(toEmail: string, otpCode: string): Promise<{ delivered: boolean; providerNotConfigured?: boolean; info?: string }> {
  const host = process.env.SMTP_HOST;
  const port = Number(process.env.SMTP_PORT) || 587;
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;
  const from = process.env.SMTP_FROM || '"YuvaMitraa" <noreply@yuvamitraa.gov.in>';

  if (host && user && pass) {
    try {
      const transporter = nodemailer.createTransport({
        host,
        port,
        secure: port === 465,
        auth: { user, pass }
      });
      await transporter.sendMail({
        from,
        to: toEmail,
        subject: `Your YuvaMitraa Verification Code: ${otpCode}`,
        text: `Your YuvaMitraa 6-digit verification code is: ${otpCode}\n\nThis OTP is valid for 5 minutes. Do not share this code with anyone.`,
        html: `
          <div style="font-family: Arial, sans-serif; max-width: 500px; margin: 0 auto; padding: 24px; border: 1px solid #fed7aa; border-radius: 16px; background-color: #fffaf5;">
            <h2 style="color: #ea580c; text-align: center; margin: 0;">YuvaMitraa</h2>
            <p style="color: #64748b; font-size: 13px; text-align: center; margin: 4px 0 20px 0;">National Youth Career Gateway</p>
            <div style="background: white; padding: 20px; border-radius: 12px; border: 1px solid #fed7aa; text-align: center;">
              <p style="font-size: 14px; color: #334155; margin-bottom: 8px;">Your 6-Digit Email Verification Code is:</p>
              <div style="font-size: 32px; font-weight: bold; letter-spacing: 8px; color: #ea580c; padding: 12px 0;">
                ${otpCode}
              </div>
              <p style="font-size: 12px; color: #94a3b8; margin-top: 8px;">Valid for 5 minutes. If you did not request this code, please ignore this email.</p>
            </div>
          </div>
        `
      });
      return { delivered: true };
    } catch (err: any) {
      console.warn('[Email Warning] SMTP delivery failed:', err.message);
      return { delivered: false, info: err.message };
    }
  } else {
    console.warn(`[Email Service Notice] SMTP credentials are not configured; cannot deliver OTP to ${toEmail}.`);
    return { delivered: false, providerNotConfigured: true, info: 'SMTP credentials not configured in environment.' };
  }
}

async function sendEmailPasswordResetLink(toEmail: string, resetLink: string): Promise<{ delivered: boolean; providerNotConfigured?: boolean; info?: string }> {
  const host = process.env.SMTP_HOST;
  const port = Number(process.env.SMTP_PORT) || 587;
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;
  const from = process.env.SMTP_FROM || '"YuvaMitraa" <noreply@yuvamitraa.gov.in>';

  if (host && user && pass) {
    try {
      const transporter = nodemailer.createTransport({
        host,
        port,
        secure: port === 465,
        auth: { user, pass }
      });
      await transporter.sendMail({
        from,
        to: toEmail,
        subject: 'Reset your YuvaMitraa password',
        text: `Hello,\n\nWe received a request to reset your YuvaMitraa password. Use the link below:\n\n${resetLink}\n\nThis link is valid for 1 hour. If you did not request this, you can ignore this email.`,
        html: `
          <div style="font-family: Arial, sans-serif; max-width: 500px; margin: 0 auto; padding: 24px; border: 1px solid #fed7aa; border-radius: 16px; background-color: #fffaf5;">
            <h2 style="color: #ea580c; text-align: center; margin: 0;">YuvaMitraa</h2>
            <p style="color: #64748b; font-size: 13px; text-align: center; margin: 4px 0 20px 0;">National Youth Career Gateway</p>
            <div style="background: white; padding: 24px; border-radius: 12px; border: 1px solid #fed7aa; text-align: center;">
              <p style="font-size: 15px; color: #1e293b; font-weight: 600; margin-bottom: 8px;">Password Reset Request</p>
              <p style="font-size: 13px; color: #64748b; margin-bottom: 20px;">We received a request to reset your password. Click the button below to choose a new password.</p>
              <a href="${resetLink}" style="display: inline-block; background-color: #ea580c; color: white; padding: 12px 24px; border-radius: 8px; text-decoration: none; font-weight: bold; font-size: 14px;">Reset Password</a>
              <p style="font-size: 12px; color: #94a3b8; margin-top: 20px;">Or copy and paste this link:<br/><a href="${resetLink}" style="color: #ea580c; word-break: break-all;">${resetLink}</a></p>
            </div>
          </div>
        `
      });
      return { delivered: true };
    } catch (err: any) {
      console.warn('[Email Warning] SMTP password reset delivery failed:', err.message);
      return { delivered: false, info: err.message };
    }
  } else {
    console.warn(`[Email Service Notice] SMTP_HOST not configured; cannot deliver password reset link to ${toEmail}.`);
    return { delivered: false, providerNotConfigured: true, info: 'SMTP credentials not configured in environment.' };
  }
}

function normalizePhone(phone: string): string {
  return phone.replace(/[^0-9]/g, '').slice(-10);
}

// User Record Interface
interface StudentProjectRecord {
  id: string;
  title: string;
  description: string;
  technologies: string[];
  liveLink?: string;
  githubLink?: string;
}

interface UserRecord {
  id: string;
  name: string;
  email: string;
  phone: string;
  role: 'student' | 'recruiter' | 'experienced' | 'college' | 'admin';
  currentRole?: string;
  yearsOfExperience?: string;
  passwordHash: string;
  passwordSalt: string;
  college?: string;
  collegeId?: string;
  branch?: string;
  course?: string;
  studyYear?: string;
  rollNumber?: string;
  cgpa?: string;
  graduationYear?: string;
  companyName?: string;
  designation?: string;
  cinOrRegistrationNumber?: string;
  industry?: string;
  companyWebsite?: string;
  collegeAisheCode?: string;
  collegeWebsite?: string;
  accreditation?: string;
  adminLevel?: string;
  isVerified: boolean;
  verificationStatus?: 'pending' | 'verified' | 'rejected';
  verificationEvidence?: string;
  status: 'active' | 'suspended';
  createdAt: string;
  lastLoginAt?: string;
  photoUrl: string;
  education?: string;
  institution?: string;
  skills?: string[];
  nonTechnicalSkills?: string[];
  interests?: string[];
  projects?: StudentProjectRecord[];
  githubUrl?: string;
  linkedinUrl?: string;
  portfolioUrl?: string;
  location?: string;
  preferredLocation?: string;
  workModePreference?: 'Online' | 'Offline' | 'Hybrid' | 'Any';
  age?: number;
  preferredRoles?: string[];
  preferredDomain?: string;
  careerGoals?: string;
  resumeFileName?: string;
  resumeText?: string;
  resumeUpdatedAt?: string;
  profileUpdatedAt?: string;
  updatedAt?: string;
  enrolledCourses?: Array<{ courseId: string; completedModuleIds: string[]; passed?: boolean; finalScore?: number; certificateId?: string }>;
  savedJobIds?: string[];
  badges?: string[];
  streakDays?: number;
  xpPoints?: number;
}

// Registered Users Store (populated exclusively through real registration and verified Firebase sessions)
const usersDatabase: UserRecord[] = [];

// Ecosystem Databases (Colleges, Companies, Jobs, Applications, Verification Requests, Notifications)
interface CollegeRecord {
  id: string;
  name: string;
  aisheCode: string;
  email: string;
  phone: string;
  website: string;
  state: string;
  city: string;
  accreditation: string;
  contactPerson: string;
  designation: string;
  departments: string[];
  isVerified: boolean;
  verificationStatus: 'pending' | 'verified' | 'rejected';
  verificationNotes?: string;
  enrolledStudentsCount: number;
  activeDrivesCount: number;
  registeredAt: string;
}

const collegesDatabase: CollegeRecord[] = [
  {
    id: 'col-1',
    name: 'National Institute of Technology Delhi',
    aisheCode: 'U-0610',
    email: 'placement@nitdelhi.ac.in',
    phone: '+91 11 3386 1000',
    website: 'https://nitdelhi.ac.in',
    state: 'Delhi',
    city: 'New Delhi',
    accreditation: 'NIRF Ranked #51 | Institute of National Importance',
    contactPerson: 'Prof. R. Anand',
    designation: 'Head, Training & Placement Cell',
    departments: ['Computer Science & Engineering', 'Electronics & Communication', 'Mechanical Engineering', 'Electrical Engineering'],
    isVerified: true,
    verificationStatus: 'verified',
    verificationNotes: 'Official AISHE verification approved via Ministry of Education Portal',
    enrolledStudentsCount: 420,
    activeDrivesCount: 6,
    registeredAt: '2026-01-10T10:00:00Z'
  },
  {
    id: 'col-2',
    name: 'University of Delhi (North Campus)',
    aisheCode: 'U-0109',
    email: 'placements@du.ac.in',
    phone: '+91 11 2766 7011',
    website: 'https://du.ac.in',
    state: 'Delhi',
    city: 'New Delhi',
    accreditation: 'NAAC A++ | Central University',
    contactPerson: 'Dr. Sunita Kapoor',
    designation: 'Central Placement Officer',
    departments: ['Computer Science', 'Commerce & Economics', 'Mathematical Sciences', 'Management Studies'],
    isVerified: true,
    verificationStatus: 'verified',
    verificationNotes: 'Central University accredited verification confirmed',
    enrolledStudentsCount: 1850,
    activeDrivesCount: 12,
    registeredAt: '2026-01-12T10:00:00Z'
  },
  {
    id: 'col-3',
    name: 'Anna University College of Engineering, Guindy',
    aisheCode: 'U-0436',
    email: 'cuic.annauniv@gmail.com',
    phone: '+91 44 2235 7000',
    website: 'https://annauniv.edu',
    state: 'Tamil Nadu',
    city: 'Chennai',
    accreditation: 'NAAC A++ | State Technological University',
    contactPerson: 'Dr. K. Senthil Kumar',
    designation: 'Director, Centre for University-Industry Collaboration',
    departments: ['Information Technology', 'Computer Technology', 'Mechanical', 'Bio-Medical'],
    isVerified: true,
    verificationStatus: 'verified',
    verificationNotes: 'Verified state university portal integration',
    enrolledStudentsCount: 960,
    activeDrivesCount: 8,
    registeredAt: '2026-01-18T10:00:00Z'
  }
];

interface CompanyRecord {
  id: string;
  companyName: string;
  cinOrRegistration: string;
  officialEmail: string;
  phone: string;
  website: string;
  industry: string;
  companySize: string;
  headquarters: string;
  about: string;
  isVerified: boolean;
  verificationStatus: 'pending' | 'verified' | 'rejected';
  verificationEvidence?: string;
  activeJobsCount: number;
  registeredAt: string;
}

const companiesDatabase: CompanyRecord[] = [
  {
    id: 'comp-1',
    companyName: 'BharatTech Innovations',
    cinOrRegistration: 'U72200DL2021PTC384729',
    officialEmail: 'hr@bharattech.com',
    phone: '+91 11 4982 3300',
    website: 'https://bharattech.com',
    industry: 'Financial Technology & Software',
    companySize: '250-500 employees',
    headquarters: 'Okhla Phase III, New Delhi',
    about: 'Leading homegrown fintech building inclusive payment systems and digital loan underwriting technology for semi-urban enterprises.',
    isVerified: true,
    verificationStatus: 'verified',
    verificationEvidence: 'CIN Verified: U72200DL2021PTC384729 (Ministry of Corporate Affairs Gateway)',
    activeJobsCount: 3,
    registeredAt: '2026-01-10T10:00:00Z'
  },
  {
    id: 'comp-2',
    companyName: 'DataVyuha Labs',
    cinOrRegistration: 'U72900UP2022PTC164821',
    officialEmail: 'talent@datavyuha.ai',
    phone: '+91 120 4882 100',
    website: 'https://datavyuha.ai',
    industry: 'AI & Data Engineering',
    companySize: '50-100 employees',
    headquarters: 'Noida Sector 62, Uttar Pradesh',
    about: 'Specialized enterprise AI labs developing large language model agents and automated analytics pipelines for Indian government & enterprises.',
    isVerified: true,
    verificationStatus: 'verified',
    verificationEvidence: 'Startup India Certified: DIPP94812 & MCA Registered',
    activeJobsCount: 2,
    registeredAt: '2026-02-01T10:00:00Z'
  },
  {
    id: 'comp-3',
    companyName: 'Tata Consultancy Services (TCS Youth Gateway)',
    cinOrRegistration: 'L22210MH1995PLC084781',
    officialEmail: 'campus.careers@tcs.com',
    phone: '+91 22 6778 9999',
    website: 'https://tcs.com',
    industry: 'Information Technology & Consulting',
    companySize: '500,000+ employees',
    headquarters: 'Mumbai, Maharashtra',
    about: 'Global technology transformation leader providing verified entry-level internships and skill acceleration programs across Indian campuses.',
    isVerified: true,
    verificationStatus: 'verified',
    verificationEvidence: 'Public Listed Corporate CIN: L22210MH1995PLC084781 (BSE/NSE Verified)',
    activeJobsCount: 5,
    registeredAt: '2026-01-05T10:00:00Z'
  }
];

interface JobRecord {
  id: string;
  title: string;
  company: string;
  companyLogo?: string;
  creatorId?: string;
  creatorRole?: 'recruiter' | 'college' | 'admin';
  collegeId?: string;
  targetColleges?: string[];
  location: string;
  city: string;
  coordinates: { lat: number; lng: number };
  type: 'internship' | 'part-time' | 'full-time' | 'remote';
  category: 'Tech' | 'Marketing' | 'Finance' | 'Design' | 'Government' | 'Operations' | 'Healthcare';
  stipend: string;
  stipendAmount: number;
  duration: string;
  requiredSkills: string[];
  eligibility?: string;
  description: string;
  responsibilities: string[];
  perks: string[];
  deadline: string;
  applicantsCount: number;
  postedDate: string;
  isVerified: boolean;
  verificationStatus: 'pending' | 'approved' | 'rejected';
  verificationEvidence?: string;
  opportunitySource:
    | 'Direct Employer'
    | 'College Placement Cell'
    | 'National Career Service (NCS)'
    | 'AICTE Portal'
    | 'IndianAPI Jobs'
    | 'Arbeitnow'
    | 'Remotive'
    | 'Firestore Verified'
    | 'Verified Partner'
    | string;
  externalSourceUrl?: string;
  originalUrl?: string;
  dateVerified?: string;
  isGovernmentSponsored?: boolean;
}

// Live recruiter/college/admin-submitted opportunities only (never hardcoded fake or demo internships)
const LEGACY_DEMO_JOB_IDS = new Set(['job-1', 'job-2', 'job-3', 'job-4']);
const jobsDatabase: JobRecord[] = [];

interface ApplicationRecord {
  id: string;
  jobId: string;
  jobTitle: string;
  company: string;
  candidateId: string;
  candidateName: string;
  candidateEmail: string;
  candidatePhone?: string;
  candidateCollege?: string;
  candidateBranch?: string;
  candidateGraduationYear?: string;
  candidateSkills?: string[];
  candidateResumeText?: string;
  candidateResumeUrl?: string;
  status: 'Applied' | 'Under Review' | 'Shortlisted' | 'Interview' | 'Selected' | 'Rejected';
  appliedDate: string;
  updatedDate?: string;
  coverLetter?: string;
  matchScore?: number;
  interviewDate?: string;
  interviewTime?: string;
  interviewMode?: 'Online (Google Meet/Zoom)' | 'In-Person / Campus';
  interviewLinkOrVenue?: string;
  recruiterFeedback?: string;
  notes?: string;
}

const applicationsDatabase: ApplicationRecord[] = [];

interface NotificationRecord {
  id: string;
  userId?: string;
  targetRole?: 'student' | 'college' | 'recruiter' | 'admin' | 'all';
  title: string;
  message: string;
  date: string;
  type: 'job' | 'course' | 'streak' | 'application' | 'interview' | 'announcement' | 'verification';
  read: boolean;
  actionTab?: string;
  actionPayload?: any;
}

const notificationsDatabase: NotificationRecord[] = [];

interface CertificateRecord {
  id: string;
  userId: string;
  certificateCode: string;
  studentName: string;
  courseId: string;
  courseTitle: string;
  issueDate: string;
  scorePercentage: number;
  qrData: string;
  instructor: string;
  source: 'earned' | 'uploaded';
  issuer?: string;
  credentialUrl?: string;
  fileName?: string;
  createdAt: string;
}

const certificatesDatabase: CertificateRecord[] = [];

interface VerificationRequestRecord {
  id: string;
  entityId: string;
  entityType: 'college' | 'company' | 'opportunity';
  name: string;
  identifier: string; // AISHE or CIN
  submittedAt: string;
  status: 'pending' | 'approved' | 'rejected';
  details: string;
  officialDocument?: string;
  actionNotes?: string;
}

const verificationRequestsDatabase: VerificationRequestRecord[] = [
  {
    id: 'vreq-1',
    entityId: 'col-seed-pending',
    entityType: 'college',
    name: 'Government Engineering College Raipur',
    identifier: 'AISHE: C-44120',
    submittedAt: new Date(Date.now() - 172800000).toISOString(),
    status: 'pending',
    details: 'State Government engineering institution requesting official placement cell verification. AISHE code C-44120.',
    actionNotes: 'Awaiting administrator AISHE portal review.'
  },
  {
    id: 'vreq-2',
    entityId: 'comp-seed-pending',
    entityType: 'company',
    name: 'NextGen Agritech Solutions Pvt Ltd',
    identifier: 'CIN: U01100KA2023PTC178942',
    submittedAt: new Date(Date.now() - 86400000).toISOString(),
    status: 'pending',
    details: 'Bangalore-based Agri-fintech startup seeking corporate recruiter badge to post paid IoT & data internships.',
    actionNotes: 'MCA portal registration submitted.'
  }
];

// In-Memory Security & Session Stores
const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_DURATION_MS = 15 * 60 * 1000; // 15 minutes lockout
const OTP_EXPIRY_MS = 5 * 60 * 1000; // 5 minutes
const OTP_RESEND_COOLDOWN_MS = 60 * 1000; // 60 seconds countdown

interface LoginAttemptRecord {
  count: number;
  lockedUntil?: number;
}

const loginAttempts = new Map<string, LoginAttemptRecord>();

interface OtpRecord {
  hash?: string;
  code?: string;
  identifier: string;
  expiresAt: number;
  lastSentAt: number;
  attempts: number;
  payload?: any;
}

const otpStore = new Map<string, OtpRecord>();

interface RegistrationSession {
  token: string;
  identifier: string;
  type: 'email' | 'mobile';
  expiresAt: number;
}

const registrationSessions = new Map<string, RegistrationSession>();

interface SessionRecord {
  token: string;
  userId: string;
  createdAt: number;
  expiresAt: number;
}

const sessions = new Map<string, SessionRecord>();

interface AuditLog {
  id: string;
  timestamp: string;
  event: string;
  identifier: string;
  role?: string;
  status: 'SUCCESS' | 'FAILED' | 'BLOCKED';
  ip?: string;
  details?: string;
}

const auditLogs: AuditLog[] = [];
let certificatesIssuedCount = 0;

function recordAuditLog(event: string, identifier: string, status: 'SUCCESS' | 'FAILED' | 'BLOCKED', details?: string, role?: string, ip?: string) {
  auditLogs.unshift({
    id: `log-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    timestamp: new Date().toISOString(),
    event,
    identifier,
    role,
    status,
    ip: ip || '127.0.0.1',
    details
  });
  if (auditLogs.length > 200) auditLogs.pop();
}

function sanitizeUser(user: UserRecord) {
  const { passwordHash, passwordSalt, ...safeUser } = user;
  return safeUser;
}

const CITY_COORDINATES: Array<{ keywords: string[]; coords: { lat: number; lng: number } }> = [
  { keywords: ['bengaluru', 'bangalore'], coords: { lat: 12.9716, lng: 77.5946 } },
  { keywords: ['mumbai', 'navi mumbai', 'thane'], coords: { lat: 19.0760, lng: 72.8777 } },
  { keywords: ['hyderabad', 'secunderabad'], coords: { lat: 17.3850, lng: 78.4867 } },
  { keywords: ['chennai'], coords: { lat: 13.0827, lng: 80.2707 } },
  { keywords: ['pune'], coords: { lat: 18.5204, lng: 73.8567 } },
  { keywords: ['kolkata'], coords: { lat: 22.5726, lng: 88.3639 } },
  { keywords: ['noida', 'greater noida'], coords: { lat: 28.5355, lng: 77.3910 } },
  { keywords: ['gurugram', 'gurgaon'], coords: { lat: 28.4595, lng: 77.0266 } },
  { keywords: ['ahmedabad'], coords: { lat: 23.0225, lng: 72.5714 } },
  { keywords: ['jaipur'], coords: { lat: 26.9124, lng: 75.7873 } },
  { keywords: ['mysuru', 'mysore'], coords: { lat: 12.2958, lng: 76.6394 } },
  { keywords: ['mangaluru', 'mangalore'], coords: { lat: 12.9141, lng: 74.8560 } },
  { keywords: ['hubballi', 'hubli', 'dharwad'], coords: { lat: 15.3647, lng: 75.1240 } },
  { keywords: ['chandigarh', 'mohali'], coords: { lat: 30.7333, lng: 76.7794 } },
  { keywords: ['kochi', 'ernakulam'], coords: { lat: 9.9312, lng: 76.2673 } },
  { keywords: ['indore'], coords: { lat: 22.7196, lng: 75.8577 } },
  { keywords: ['bhopal'], coords: { lat: 23.2599, lng: 77.4126 } },
  { keywords: ['lucknow'], coords: { lat: 26.8467, lng: 80.9462 } },
  { keywords: ['patna'], coords: { lat: 25.5941, lng: 85.1376 } },
  { keywords: ['raipur'], coords: { lat: 21.2514, lng: 81.6296 } },
  { keywords: ['bhubaneswar'], coords: { lat: 20.2961, lng: 85.8245 } },
  { keywords: ['thiruvananthapuram', 'trivandrum'], coords: { lat: 8.5241, lng: 76.9366 } },
  { keywords: ['coimbatore'], coords: { lat: 11.0168, lng: 76.9558 } },
  { keywords: ['nagpur'], coords: { lat: 21.1458, lng: 79.0882 } },
  { keywords: ['delhi', 'new delhi', 'ncr'], coords: { lat: 28.6139, lng: 77.2090 } },
];

function resolveIndianCityCoordinates(location?: string): { lat: number; lng: number } {
  const lower = String(location || '').toLowerCase();
  for (const entry of CITY_COORDINATES) {
    if (entry.keywords.some(k => lower.includes(k))) {
      return entry.coords;
    }
  }
  return { lat: 20.5937, lng: 78.9629 };
}

async function authenticateRequest(req: Request): Promise<UserRecord | null> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return null;
  }
  const token = authHeader.split(' ')[1];
  const session = sessions.get(token);
  if (session && Date.now() <= session.expiresAt) {
    const u = usersDatabase.find(user => user.id === session.userId);
    if (u && u.status !== 'suspended') return u;
  } else if (session) {
    sessions.delete(token);
  }

  try {
    const decoded = await verifyFirebaseIdToken(token);
    const decodedEmail = String(decoded.email || '').toLowerCase();
    const u = usersDatabase.find(
      user => user.id === decoded.uid || (decodedEmail && user.email.toLowerCase() === decodedEmail)
    );
    if (u && u.status !== 'suspended') return u;
  } catch {
    return null;
  }
  return null;
}

const DATA_DIR = path.resolve(__dirname, '.data');
const DATA_FILE = path.join(DATA_DIR, 'store.json');

function loadStore() {
  try {
    if (!fs.existsSync(DATA_FILE)) return;
    const raw = fs.readFileSync(DATA_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed.users)) {
      usersDatabase.splice(0, usersDatabase.length, ...parsed.users);
    }
    if (Array.isArray(parsed.colleges)) {
      collegesDatabase.splice(0, collegesDatabase.length, ...parsed.colleges);
    }
    if (Array.isArray(parsed.companies)) {
      companiesDatabase.splice(0, companiesDatabase.length, ...parsed.companies);
    }
    if (Array.isArray(parsed.jobs)) {
      const genuineJobs = parsed.jobs.filter((j: any) => j && j.id && !LEGACY_DEMO_JOB_IDS.has(String(j.id)));
      jobsDatabase.splice(0, jobsDatabase.length, ...genuineJobs);
    }
    if (Array.isArray(parsed.applications)) {
      applicationsDatabase.splice(0, applicationsDatabase.length, ...parsed.applications);
    }
    if (Array.isArray(parsed.notifications)) {
      notificationsDatabase.splice(0, notificationsDatabase.length, ...parsed.notifications);
    }
    if (Array.isArray(parsed.verificationRequests)) {
      verificationRequestsDatabase.splice(0, verificationRequestsDatabase.length, ...parsed.verificationRequests);
    }
    if (Array.isArray(parsed.auditLogs)) {
      auditLogs.splice(0, auditLogs.length, ...parsed.auditLogs.slice(0, 200));
    }
    if (Array.isArray(parsed.sessions)) {
      const now = Date.now();
      sessions.clear();
      for (const s of parsed.sessions) {
        if (s && s.token && s.userId && s.expiresAt > now) {
          sessions.set(s.token, s);
        }
      }
    }
    if (Array.isArray(parsed.certificates)) {
      certificatesDatabase.splice(0, certificatesDatabase.length, ...parsed.certificates);
    }
    if (typeof parsed.certificatesIssuedCount === 'number') {
      certificatesIssuedCount = parsed.certificatesIssuedCount;
    }
  } catch (err: any) {
    console.warn('[Store] Failed to load persisted store:', err?.message || err);
  }
}

let isStoreWriteInFlight = false;
let isStoreWriteQueued = false;
let storeSaveTimer: ReturnType<typeof setTimeout> | null = null;

async function flushStoreAsync() {
  if (isStoreWriteInFlight) {
    isStoreWriteQueued = true;
    return;
  }
  isStoreWriteInFlight = true;
  try {
    if (!fs.existsSync(DATA_DIR)) {
      await fs.promises.mkdir(DATA_DIR, { recursive: true });
    }
    const payload = {
      users: usersDatabase,
      colleges: collegesDatabase,
      companies: companiesDatabase,
      jobs: jobsDatabase,
      applications: applicationsDatabase,
      notifications: notificationsDatabase,
      verificationRequests: verificationRequestsDatabase,
      auditLogs: auditLogs.slice(0, 200),
      sessions: Array.from(sessions.values()).filter(s => s.expiresAt > Date.now()),
      certificates: certificatesDatabase,
      certificatesIssuedCount,
      reportedJobs: typeof reportedJobsStore !== 'undefined' ? reportedJobsStore : [],
    };
    const tmpFile = `${DATA_FILE}.${process.pid}.tmp`;
    await fs.promises.writeFile(tmpFile, JSON.stringify(payload), 'utf8');
    await fs.promises.rename(tmpFile, DATA_FILE);
  } catch (err: any) {
    console.warn('[Store] Failed to save persisted store:', err?.message || err);
  } finally {
    isStoreWriteInFlight = false;
    if (isStoreWriteQueued) {
      isStoreWriteQueued = false;
      void flushStoreAsync();
    }
  }
}

function saveStore() {
  if (storeSaveTimer) return;
  storeSaveTimer = setTimeout(() => {
    storeSaveTimer = null;
    void flushStoreAsync();
  }, 50);
}

loadStore();

// Build strictly UID- and role-scoped initial session payload in one round-trip
function buildUserInitialData(user: UserRecord) {
  const userCerts = certificatesDatabase.filter(c => c.userId === user.id);

  let userApps = applicationsDatabase;
  if (user.role === 'student' || user.role === 'experienced') {
    const emailLower = user.email.toLowerCase();
    userApps = applicationsDatabase.filter(
      a => a.candidateId === user.id || (!a.candidateId && a.candidateEmail.toLowerCase() === emailLower)
    );
  } else if (user.role === 'recruiter') {
    const ownedJobIds = new Set(jobsDatabase.filter(j => j.creatorId === user.id).map(j => j.id));
    const companyLower = (user.companyName || '').toLowerCase();
    userApps = applicationsDatabase.filter(
      a => ownedJobIds.has(a.jobId) || (companyLower && a.company.toLowerCase() === companyLower)
    );
  } else if (user.role === 'college') {
    const userCollegeLower = (user.college || '').toLowerCase();
    userApps = userCollegeLower
      ? applicationsDatabase.filter(a => a.candidateCollege?.toLowerCase().includes(userCollegeLower))
      : [];
  }

  const userNotifs = notificationsDatabase.filter(n => {
    if (n.userId) return n.userId === user.id;
    return n.targetRole === 'all' || n.targetRole === user.role;
  });

  return {
    certificates: userCerts,
    applications: userApps,
    notifications: userNotifs,
  };
}

// ------------------------------------------
// AUTH API ENDPOINTS
// ------------------------------------------

// 0a. Direct User Registration (Email and Password, No OTP)
app.post('/api/auth/register', (req: Request, res: Response) => {
  try {
    const { name, email, password, confirmPassword, role = 'student', college, course, location, firebaseUid } = req.body;
    const clientIp = req.ip || req.socket.remoteAddress || '127.0.0.1';

    if (!name || !String(name).trim()) {
      return res.status(400).json({ error: 'Full Name is required.' });
    }

    if (!email || !String(email).trim()) {
      return res.status(400).json({ error: 'Email address is required.' });
    }

    const cleanEmail = String(email).trim().toLowerCase();
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(cleanEmail)) {
      return res.status(400).json({ error: 'Please enter a valid email address.' });
    }

    if (!password) {
      return res.status(400).json({ error: 'Password is required.' });
    }

    if (String(password).length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters long.' });
    }

    if (confirmPassword !== undefined && password !== confirmPassword) {
      return res.status(400).json({ error: 'Passwords do not match. Please re-enter your password.' });
    }

    // Check if account already exists
    const existing = usersDatabase.find(u => u.email.toLowerCase() === cleanEmail);
    if (existing) {
      return res.status(400).json({ 
        error: 'An account with this email address already exists. Please sign in instead.' 
      });
    }

    // Enforce strict public role whitelist: only student, recruiter, or experienced
    if (role !== 'student' && role !== 'recruiter' && role !== 'experienced') {
      recordAuditLog('UNAUTHORIZED_ROLE_SIGNUP', cleanEmail, 'BLOCKED', `Blocked unauthorized role registration attempt: ${String(role)}`, undefined, clientIp);
      return res.status(403).json({
        code: 'auth/unauthorized-role',
        error: 'Unauthorized role selection. Please select Student, Recruiter, or Experienced Candidate.'
      });
    }

    // Hash password with PBKDF2
    const { hash, salt } = hashPassword(String(password));
    const newUserId = firebaseUid || `usr-${Date.now()}`;
    const selectedRole: 'student' | 'recruiter' | 'experienced' = role;

    const isPendingRole = selectedRole === 'recruiter';
    const isAutoVerified = selectedRole === 'student' || selectedRole === 'experienced';

    const newUser: UserRecord = {
      id: newUserId,
      name: String(name).trim(),
      email: cleanEmail,
      phone: req.body.phone ? normalizePhone(req.body.phone) : '',
      role: selectedRole,
      currentRole: selectedRole === 'experienced' ? (req.body.currentRole?.trim() || '') : undefined,
      yearsOfExperience: selectedRole === 'experienced' ? (req.body.yearsOfExperience?.trim() || '') : undefined,
      passwordHash: hash,
      passwordSalt: salt,
      college: college?.trim() || '',
      branch: req.body.branch?.trim() || undefined,
      course: course?.trim() || undefined,
      studyYear: req.body.studyYear || undefined,
      rollNumber: req.body.rollNumber?.trim() || '',
      cgpa: req.body.cgpa?.trim() || '',
      graduationYear: req.body.graduationYear || '',
      education: req.body.education || (selectedRole === 'experienced' ? 'Working Professional' : ''),
      institution: college?.trim() || '',
      companyName: selectedRole === 'recruiter' ? (req.body.companyName?.trim() || String(name).trim()) : undefined,
      cinOrRegistrationNumber: req.body.cinOrRegistrationNumber?.trim() || '',
      industry: req.body.industry?.trim() || '',
      companyWebsite: req.body.companyWebsite?.trim() || '',
      designation: req.body.designation?.trim() || (selectedRole === 'recruiter' ? 'HR / Talent Lead' : (selectedRole === 'experienced' ? (req.body.currentRole?.trim() || '') : undefined)),
      isVerified: isAutoVerified,
      verificationStatus: isAutoVerified ? 'verified' : 'pending',
      verificationEvidence: isAutoVerified ? 'Registered Account' : undefined,
      status: 'active',
      createdAt: new Date().toISOString(),
      lastLoginAt: new Date().toISOString(),
      photoUrl: '',
      skills: Array.isArray(req.body.skills) ? req.body.skills : [],
      interests: Array.isArray(req.body.interests) ? req.body.interests : [],
      location: location?.trim() || 'India',
      preferredRoles: Array.isArray(req.body.preferredRoles) ? req.body.preferredRoles : [],
      enrolledCourses: [],
      savedJobIds: [],
      badges: isAutoVerified ? ['New Explorer'] : ['Pending Verification'],
      streakDays: 0,
      xpPoints: 0
    };

    usersDatabase.push(newUser);

    // Public signup no longer permits college role creation

    // If Recruiter / Company, register in companiesDatabase & submit verification request
    if (selectedRole === 'recruiter') {
      const companyRecord: CompanyRecord = {
        id: `comp-${Date.now()}`,
        companyName: newUser.companyName || newUser.name,
        cinOrRegistration: newUser.cinOrRegistrationNumber || 'CIN-PENDING',
        officialEmail: cleanEmail,
        phone: newUser.phone || '+91 11 0000 0000',
        website: newUser.companyWebsite || 'https://company.com',
        industry: newUser.industry || 'Information Technology',
        companySize: req.body.companySize || '50-200 employees',
        headquarters: location?.trim() || 'New Delhi, India',
        about: req.body.about || `${newUser.companyName} official recruitment account on YuvaMitraa.`,
        isVerified: false,
        verificationStatus: 'pending',
        activeJobsCount: 0,
        registeredAt: new Date().toISOString()
      };
      companiesDatabase.push(companyRecord);

      verificationRequestsDatabase.unshift({
        id: `vreq-${Date.now()}`,
        entityId: companyRecord.id,
        entityType: 'company',
        name: companyRecord.companyName,
        identifier: companyRecord.cinOrRegistration,
        submittedAt: new Date().toISOString(),
        status: 'pending',
        details: `New employer registered: ${companyRecord.companyName} (${cleanEmail}). CIN: ${companyRecord.cinOrRegistration}.`
      });

      notificationsDatabase.unshift({
        id: `notif-${Date.now()}`,
        targetRole: 'admin',
        title: 'New Company Verification Request',
        message: `${companyRecord.companyName} registered with CIN ${companyRecord.cinOrRegistration}. Review for verified badge.`,
        date: 'Just now',
        type: 'verification',
        read: false,
        actionTab: 'admin'
      });
    }

    // Create session token
    const token = generateSessionToken();
    sessions.set(token, {
      token,
      userId: newUser.id,
      createdAt: Date.now(),
      expiresAt: Date.now() + 30 * 24 * 60 * 60 * 1000
    });

    recordAuditLog('USER_REGISTER', cleanEmail, 'SUCCESS', `New user registered as ${newUser.role}`, newUser.role, clientIp);
    saveStore();

    const welcomeMsg = isPendingRole 
      ? `Welcome to YuvaMitraa, ${newUser.name}! Your ${selectedRole} profile has been submitted for official verification.`
      : `Welcome to YuvaMitraa, ${newUser.name}! Your account is now active.`;

    return res.json({
      success: true,
      token,
      user: sanitizeUser(newUser),
      role: newUser.role,
      isNewUser: true,
      initialData: buildUserInitialData(newUser),
      message: welcomeMsg
    });
  } catch (error: any) {
    console.error('Registration error:', error);
    return res.status(500).json({ error: 'Internal server registration error. Please try again.' });
  }
});

// 0b. Send Secure Password Reset Link via Email
app.post('/api/auth/send-password-reset-link', async (req: Request, res: Response) => {
  try {
    const { email } = req.body;
    const clientIp = req.ip || req.socket.remoteAddress || '127.0.0.1';

    if (!email || !String(email).trim()) {
      return res.status(400).json({ error: 'Email address is required.' });
    }

    if (!isEmailConfigured()) {
      return res.status(503).json({
        error: 'Email delivery service (SMTP) is not configured on this server. Please use Firebase Forgot Password.'
      });
    }

    const cleanEmail = String(email).trim().toLowerCase();
    const user = usersDatabase.find(u => u.email.toLowerCase() === cleanEmail);

    const hostHeader = req.get('host') || 'localhost:3000';
    const protocol = req.protocol || 'http';
    const resetLink = `${protocol}://${hostHeader}/?reset_email=${encodeURIComponent(cleanEmail)}`;

    if (user) {
      const mailResult = await sendEmailPasswordResetLink(cleanEmail, resetLink);
      if (!mailResult.delivered) {
        return res.status(503).json({ error: 'Failed to dispatch reset email. Please try again later.' });
      }
      recordAuditLog('PASSWORD_RESET_LINK_SENT', cleanEmail, 'SUCCESS', 'Password reset email link dispatched', user.role, clientIp);
    } else {
      recordAuditLog('PASSWORD_RESET_LINK_NOT_FOUND', cleanEmail, 'FAILED', 'Password reset requested for unregistered email', undefined, clientIp);
    }

    return res.json({
      success: true,
      message: `If an account exists with ${cleanEmail}, a secure password reset link has been dispatched to your inbox.`
    });
  } catch (error: any) {
    console.error('Password reset link dispatch error:', error);
    return res.status(500).json({ error: 'Failed to process password reset request.' });
  }
});

// 1. User Login (Email or Mobile + Password)
app.post('/api/auth/login', (req: Request, res: Response) => {
  try {
    const { identifier, password, rememberMe } = req.body;
    const clientIp = req.ip || req.socket.remoteAddress || '127.0.0.1';

    if (!identifier || !password) {
      return res.status(400).json({ error: 'Email or Mobile Number and Password are required.' });
    }

    const cleanIdentifier = String(identifier).trim().toLowerCase();
    const cleanPhone = normalizePhone(cleanIdentifier);

    // Check Lockout Status
    const attemptRecord = loginAttempts.get(cleanIdentifier);
    if (attemptRecord && attemptRecord.lockedUntil && attemptRecord.lockedUntil > Date.now()) {
      const remainingSeconds = Math.ceil((attemptRecord.lockedUntil - Date.now()) / 1000);
      recordAuditLog('LOGIN_BLOCKED', cleanIdentifier, 'BLOCKED', `Account locked. Remaining seconds: ${remainingSeconds}`, undefined, clientIp);
      return res.status(429).json({
        error: `Account temporarily locked due to consecutive failed attempts. Please wait ${remainingSeconds} seconds before trying again.`,
        locked: true,
        remainingSeconds
      });
    }

    // Find User by Email or Mobile
    const user = usersDatabase.find(u => 
      u.email.toLowerCase() === cleanIdentifier || 
      normalizePhone(u.phone) === cleanPhone
    );

    if (!user) {
      // Record failed attempt
      const count = (attemptRecord ? attemptRecord.count : 0) + 1;
      let lockedUntil: number | undefined;
      if (count >= MAX_FAILED_ATTEMPTS) {
        lockedUntil = Date.now() + LOCKOUT_DURATION_MS;
      }
      loginAttempts.set(cleanIdentifier, { count, lockedUntil });
      recordAuditLog('LOGIN_FAILED', cleanIdentifier, 'FAILED', 'Account not found', undefined, clientIp);

      return res.status(401).json({
        code: 'auth/user-not-found',
        error: 'No account found with this email address.',
        notFound: true
      });
    }

    if (user.status === 'suspended') {
      recordAuditLog('LOGIN_BLOCKED', cleanIdentifier, 'BLOCKED', 'Account suspended by administrator', user.role, clientIp);
      return res.status(403).json({ error: 'This account has been suspended by an administrator. Please contact support.' });
    }

    // Strict PBKDF2 password verification (no hardcoded fallback passwords)
    const isValid = user.passwordHash && user.passwordSalt
      ? verifyPassword(password, user.passwordHash, user.passwordSalt)
      : false;

    if (!isValid) {
      const count = (attemptRecord ? attemptRecord.count : 0) + 1;
      let lockedUntil: number | undefined;
      if (count >= MAX_FAILED_ATTEMPTS) {
        lockedUntil = Date.now() + LOCKOUT_DURATION_MS;
      }
      loginAttempts.set(cleanIdentifier, { count, lockedUntil });
      recordAuditLog('LOGIN_FAILED', cleanIdentifier, 'FAILED', `Incorrect password (attempt ${count})`, user.role, clientIp);

      const remainingAttempts = Math.max(0, MAX_FAILED_ATTEMPTS - count);
      return res.status(401).json({
        code: 'auth/invalid-credential',
        error: `Incorrect password. ${remainingAttempts > 0 ? `${remainingAttempts} attempt(s) remaining before temporary lockout.` : 'Account locked for 15 minutes.'}`,
        remainingAttempts
      });
    }

    // Login Successful: Reset failed attempts
    loginAttempts.delete(cleanIdentifier);
    user.lastLoginAt = new Date().toISOString();

    // Create session token
    const token = generateSessionToken();
    const sessionDuration = rememberMe ? 30 * 24 * 60 * 60 * 1000 : 24 * 60 * 60 * 1000;
    sessions.set(token, {
      token,
      userId: user.id,
      createdAt: Date.now(),
      expiresAt: Date.now() + sessionDuration
    });

    recordAuditLog('LOGIN_SUCCESS', cleanIdentifier, 'SUCCESS', 'Password verified successfully', user.role, clientIp);
    saveStore();

    return res.json({
      success: true,
      token,
      user: sanitizeUser(user),
      role: user.role,
      initialData: buildUserInitialData(user)
    });
  } catch (error: any) {
    console.error('Login error:', error);
    return res.status(500).json({ error: 'Internal server authentication error' });
  }
});

// 1b. Passwordless / Instant OTP Login - Step 1: Request Login OTP
app.post('/api/auth/login-otp-init', async (req: Request, res: Response) => {
  try {
    const { identifier } = req.body;
    const clientIp = req.ip || req.socket.remoteAddress || '127.0.0.1';

    if (!identifier) {
      return res.status(400).json({ error: 'Email or Mobile Number is required.' });
    }

    const cleanIdentifier = String(identifier).trim().toLowerCase();
    const cleanPhone = normalizePhone(cleanIdentifier);
    const isEmailIdentifier = cleanIdentifier.includes('@');

    if (!isEmailIdentifier && !isSmsConfigured()) {
      return res.status(503).json({
        error: 'SMS OTP delivery gateway is not configured on this server. Please sign in with Email or Password.'
      });
    }
    if (isEmailIdentifier && !isEmailConfigured()) {
      return res.status(503).json({
        error: 'Email OTP delivery service (SMTP) is not configured on this server.'
      });
    }

    // Find User by Email or Mobile
    const user = usersDatabase.find(u => 
      u.email.toLowerCase() === cleanIdentifier || 
      (cleanPhone.length === 10 && normalizePhone(u.phone) === cleanPhone)
    );

    if (!user) {
      recordAuditLog('LOGIN_OTP_NOT_FOUND', cleanIdentifier, 'FAILED', 'No user found for OTP login', undefined, clientIp);
      return res.status(404).json({ 
        error: 'No account registered with this email or mobile number. Please check the details or create a new account.' 
      });
    }

    if (user.status === 'suspended') {
      recordAuditLog('LOGIN_BLOCKED', cleanIdentifier, 'BLOCKED', 'Account suspended by administrator', user.role, clientIp);
      return res.status(403).json({ error: 'This account has been suspended by an administrator. Please contact support.' });
    }

    // Rate-limit resend check
    const existingOtp = otpStore.get(user.email.toLowerCase()) || (user.phone ? otpStore.get(normalizePhone(user.phone)) : undefined);
    if (existingOtp && Date.now() - existingOtp.lastSentAt < OTP_RESEND_COOLDOWN_MS) {
      const waitSeconds = Math.ceil((OTP_RESEND_COOLDOWN_MS - (Date.now() - existingOtp.lastSentAt)) / 1000);
      return res.status(429).json({ error: `Please wait ${waitSeconds}s before requesting a new OTP.`, waitSeconds });
    }

    // Generate real 6-digit OTP and hash
    const otpCode = generateOTP();
    const delivery = await sendEmailOtp(user.email, otpCode);
    if (!delivery.delivered) {
      return res.status(503).json({ error: 'Unable to send OTP via email. Please check SMTP configuration.' });
    }

    const record: OtpRecord = {
      hash: hashOtp(otpCode),
      identifier: user.email.toLowerCase(),
      expiresAt: Date.now() + OTP_EXPIRY_MS,
      lastSentAt: Date.now(),
      attempts: 0,
      payload: { userId: user.id, action: 'LOGIN' }
    };

    otpStore.set(user.email.toLowerCase(), record);
    if (user.phone) otpStore.set(normalizePhone(user.phone), record);

    recordAuditLog('LOGIN_OTP_SENT', user.email, 'SUCCESS', `Login OTP code dispatched to ${user.role}`, user.role, clientIp);

    // Mask email for security preview
    const maskedEmail = user.email.replace(/^(.)(.*)(@.*)$/, (_m, a, b, c) => `${a}${'*'.repeat(Math.min(5, b.length))}${c}`);

    return res.json({
      success: true,
      message: `Instant login OTP sent to ${maskedEmail}`,
      identifier: user.email.toLowerCase(),
      userMasked: {
        name: user.name,
        role: user.role,
        maskedContact: maskedEmail
      },
      resendCooldown: 60
    });
  } catch (error: any) {
    console.error('Login OTP init error:', error);
    return res.status(500).json({ error: 'Failed to initiate OTP login' });
  }
});

// 1c. Passwordless / Instant OTP Login - Step 2: Verify OTP & Sign In
app.post('/api/auth/login-otp-verify', (req: Request, res: Response) => {
  try {
    const { identifier, otp, rememberMe } = req.body;
    const clientIp = req.ip || req.socket.remoteAddress || '127.0.0.1';

    if (!identifier || !otp) {
      return res.status(400).json({ error: 'Identifier and 6-digit OTP are required.' });
    }

    const cleanKey = String(identifier).trim().toLowerCase();
    const cleanPhone = normalizePhone(cleanKey);

    const record = otpStore.get(cleanKey) || (cleanPhone.length === 10 ? otpStore.get(cleanPhone) : undefined);
    if (!record || record.payload?.action !== 'LOGIN') {
      return res.status(400).json({ error: 'No active OTP login session found. Please request a new OTP.' });
    }

    if (Date.now() > record.expiresAt) {
      otpStore.delete(cleanKey);
      return res.status(400).json({ error: 'OTP has expired. Please request a new one.' });
    }

    const cleanOtp = String(otp).trim();
    const inputHash = hashOtp(cleanOtp);
    let isValidOtp = false;
    try {
      if (record.hash) {
        isValidOtp = crypto.timingSafeEqual(Buffer.from(inputHash, 'hex'), Buffer.from(record.hash, 'hex'));
      }
    } catch {
      isValidOtp = false;
    }

    if (!isValidOtp) {
      record.attempts = (record.attempts || 0) + 1;
      if (record.attempts >= 4) {
        otpStore.delete(cleanKey);
        recordAuditLog('LOGIN_OTP_FAILED', cleanKey, 'FAILED', 'Max OTP attempts exceeded', undefined, clientIp);
        return res.status(400).json({ error: 'Maximum incorrect OTP attempts exceeded. Please request a new OTP.' });
      }
      return res.status(400).json({ error: `Incorrect OTP code. ${4 - record.attempts} attempts remaining.` });
    }

    // OTP is valid!
    const user = usersDatabase.find(u => u.id === record.payload?.userId);
    if (!user) {
      return res.status(404).json({ error: 'User account not found.' });
    }

    // Clear OTP
    otpStore.delete(cleanKey);
    if (user.phone) otpStore.delete(normalizePhone(user.phone));
    loginAttempts.delete(user.email.toLowerCase());

    user.lastLoginAt = new Date().toISOString();

    // Create session token
    const token = generateSessionToken();
    const sessionDuration = rememberMe ? 30 * 24 * 60 * 60 * 1000 : 24 * 60 * 60 * 1000;
    sessions.set(token, {
      token,
      userId: user.id,
      createdAt: Date.now(),
      expiresAt: Date.now() + sessionDuration
    });

    recordAuditLog('LOGIN_OTP_SUCCESS', user.email, 'SUCCESS', 'OTP verified successfully', user.role, clientIp);
    saveStore();

    return res.json({
      success: true,
      message: `Welcome back, ${user.name}!`,
      token,
      user: sanitizeUser(user),
      role: user.role
    });
  } catch (error: any) {
    console.error('Verify login OTP error:', error);
    return res.status(500).json({ error: 'Failed to verify login OTP' });
  }
});

// 1d. Firebase Auth Verified Login / Registration Exchange
app.post('/api/auth/firebase-login', async (req: Request, res: Response) => {
  try {
    const authHeader = req.headers.authorization;
    const rawIdToken = authHeader?.startsWith('Bearer ') ? authHeader.split(' ')[1] : req.body.idToken;
    const {
      oauthAccessToken,
      phoneNumber,
      email,
      name,
      role,
      photoUrl,
      currentRole,
      yearsOfExperience,
      companyName,
      cinOrRegistrationNumber,
      rememberMe = true,
    } = req.body;
    const clientIp = req.ip || req.socket.remoteAddress || '127.0.0.1';

    let verifiedUid = '';
    let verifiedEmail = '';
    let verifiedName = name ? String(name).trim() : '';
    let verifiedPhoto = photoUrl || '';
    let verifiedPhone = phoneNumber ? normalizePhone(phoneNumber) : '';
    let verifiedClaims: Record<string, any> = {};

    if (rawIdToken) {
      try {
        const decoded = await verifyFirebaseIdToken(rawIdToken);
        verifiedUid = decoded.uid || decoded.sub || '';
        verifiedEmail = (decoded.email || '').toLowerCase();
        verifiedName = verifiedName || decoded.name || '';
        verifiedPhoto = verifiedPhoto || decoded.picture || '';
        verifiedPhone = verifiedPhone || (decoded.phone_number ? normalizePhone(decoded.phone_number) : '');
        verifiedClaims = decoded;
      } catch {
        return res.status(401).json({
          code: 'auth/invalid-token',
          error: 'Invalid or expired Firebase authentication token.'
        });
      }
    } else if (oauthAccessToken) {
      try {
        const infoRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
          headers: { Authorization: `Bearer ${oauthAccessToken}` }
        });
        if (!infoRes.ok) {
          return res.status(401).json({
            code: 'auth/invalid-token',
            error: 'Invalid or expired Google OAuth token.'
          });
        }
        const info = await infoRes.json() as Record<string, any>;
        if (!info.sub || !info.email) {
          return res.status(401).json({ code: 'auth/invalid-token', error: 'Incomplete Google profile token.' });
        }
        verifiedUid = `google-${info.sub}`;
        verifiedEmail = String(info.email).trim().toLowerCase();
        verifiedName = verifiedName || info.name || '';
        verifiedPhoto = verifiedPhoto || info.picture || '';
      } catch {
        return res.status(401).json({
          code: 'auth/invalid-token',
          error: 'Failed to verify Google OAuth token.'
        });
      }
    } else {
      return res.status(401).json({
        code: 'auth/missing-token',
        error: 'Verified Firebase ID token or Google OAuth access token is required.'
      });
    }

    if (!verifiedUid) {
      return res.status(401).json({ code: 'auth/invalid-token', error: 'Verified identity UID is required.' });
    }

    // Strictly reject client attempts to request admin or college role via public firebase-login
    if (role && role !== 'student' && role !== 'recruiter' && role !== 'experienced') {
      const hasValidAdminClaim =
        role === 'admin' &&
        verifiedClaims.admin === true &&
        verifiedClaims.email_verified === true &&
        verifiedEmail === AUTHORIZED_ADMIN_EMAIL;
      if (!hasValidAdminClaim) {
        recordAuditLog('UNAUTHORIZED_ROLE_ATTEMPT', verifiedEmail || verifiedUid, 'BLOCKED', `Blocked unauthorized role request: ${String(role)}`, undefined, clientIp);
        return res.status(403).json({
          code: 'auth/unauthorized-role',
          error: 'Unauthorized role. You do not have permission to access this role.'
        });
      }
    }

    const allowedPublicRole: 'student' | 'recruiter' | 'experienced' =
      role === 'recruiter' || role === 'experienced' ? role : 'student';

    let user = usersDatabase.find(u => u.id === verifiedUid);
    if (!user && verifiedEmail) {
      const legacyMatch = usersDatabase.find(u => u.email.toLowerCase() === verifiedEmail);
      if (legacyMatch) {
        const oldId = legacyMatch.id;
        // Migrate legacy local user ID to canonical Firebase UID so all records stay strictly UID-scoped
        if (oldId !== verifiedUid && oldId.startsWith('usr-')) {
          legacyMatch.id = verifiedUid;
          for (const appRec of applicationsDatabase) {
            if (appRec.candidateId === oldId) appRec.candidateId = verifiedUid;
          }
          for (const certRec of certificatesDatabase) {
            if (certRec.userId === oldId) certRec.userId = verifiedUid;
          }
          for (const notifRec of notificationsDatabase) {
            if (notifRec.userId === oldId) notifRec.userId = verifiedUid;
          }
          for (const [, sess] of sessions.entries()) {
            if (sess.userId === oldId) sess.userId = verifiedUid;
          }
        }
        user = legacyMatch;
      }
    }

    const isNewUser = !user;

    if (!user) {
      const generatedName = verifiedName || (verifiedPhone ? `Yuva Member (+91 ${verifiedPhone.slice(-4)})` : 'Yuva Candidate');
      const isTokenAdmin =
        verifiedClaims.admin === true &&
        verifiedClaims.email_verified === true &&
        verifiedEmail === AUTHORIZED_ADMIN_EMAIL;

      const newUser: UserRecord = {
        id: verifiedUid,
        name: generatedName,
        email: verifiedEmail || (email ? String(email).trim().toLowerCase() : `${verifiedPhone || verifiedUid}@yuvamitraa.app`),
        phone: verifiedPhone ? `+91 ${verifiedPhone}` : '',
        role: isTokenAdmin ? 'admin' : allowedPublicRole,
        currentRole: allowedPublicRole === 'experienced' ? (currentRole ? String(currentRole).trim() : undefined) : undefined,
        yearsOfExperience: allowedPublicRole === 'experienced' ? (yearsOfExperience ? String(yearsOfExperience).trim() : undefined) : undefined,
        companyName: allowedPublicRole === 'recruiter' ? (companyName ? String(companyName).trim() : generatedName) : undefined,
        cinOrRegistrationNumber: allowedPublicRole === 'recruiter' ? (cinOrRegistrationNumber ? String(cinOrRegistrationNumber).trim() : '') : undefined,
        college: '',
        course: '',
        education: isTokenAdmin ? 'Platform Administration' : (allowedPublicRole === 'experienced' ? 'Working Professional' : ''),
        isVerified: true,
        status: 'active',
        createdAt: new Date().toISOString(),
        lastLoginAt: new Date().toISOString(),
        photoUrl: verifiedPhoto || '',
        location: 'India',
        skills: [],
        interests: [],
        preferredRoles: [],
        enrolledCourses: [],
        savedJobIds: [],
        badges: [],
        streakDays: 0,
        xpPoints: 0,
        passwordHash: '',
        passwordSalt: ''
      };
      usersDatabase.push(newUser);
      user = newUser;
      recordAuditLog('FIREBASE_REGISTER', verifiedEmail || verifiedPhone || verifiedUid, 'SUCCESS', 'New user registered via Firebase Auth', user.role, clientIp);
    } else {
      if (user.status === 'suspended') {
        return res.status(403).json({ error: 'This account has been suspended by an administrator.' });
      }
      user.lastLoginAt = new Date().toISOString();
      if (verifiedPhoto && !user.photoUrl) user.photoUrl = verifiedPhoto;
      recordAuditLog('FIREBASE_LOGIN', verifiedEmail || verifiedPhone || verifiedUid, 'SUCCESS', 'Authenticated via Firebase Auth', user.role, clientIp);
    }

    const token = generateSessionToken();
    const sessionDuration = rememberMe === false ? 24 * 60 * 60 * 1000 : 30 * 24 * 60 * 60 * 1000;
    sessions.set(token, {
      token,
      userId: user.id,
      createdAt: Date.now(),
      expiresAt: Date.now() + sessionDuration
    });
    saveStore();

    return res.json({
      success: true,
      message: `Welcome, ${user.name}!`,
      token,
      user: sanitizeUser(user),
      role: user.role,
      isNewUser,
      initialData: isNewUser
        ? { certificates: [], applications: [], notifications: buildUserInitialData(user).notifications }
        : buildUserInitialData(user),
    });
  } catch (error: any) {
    console.error('Firebase login error:', error);
    return res.status(500).json({ error: 'Failed to process Firebase authentication session.' });
  }
});

// 1e. Dedicated Server-Side Admin Verification & Custom Claim Provisioning (/api/auth/admin-verify)
app.post('/api/auth/admin-verify', async (req: Request, res: Response) => {
  const clientIp = req.ip || req.socket.remoteAddress || '127.0.0.1';
  try {
    const authHeader = req.headers.authorization;
    const idToken = authHeader?.startsWith('Bearer ') ? authHeader.split(' ')[1] : req.body?.idToken;

    if (!idToken) {
      return res.status(401).json({
        code: 'auth/missing-token',
        error: 'Firebase authentication token is required for admin verification.'
      });
    }

    const decoded = await verifyFirebaseIdToken(idToken);
    const decodedEmail = String(decoded.email || '').trim().toLowerCase();

    if (decodedEmail !== AUTHORIZED_ADMIN_EMAIL) {
      recordAuditLog('ADMIN_LOGIN_DENIED', decodedEmail || decoded.uid, 'BLOCKED', 'Unauthorized email attempted admin verification', undefined, clientIp);
      return res.status(403).json({
        code: 'auth/unauthorized-role',
        error: 'Access denied. This account does not have administrator privileges.'
      });
    }

    if (decoded.email_verified !== true) {
      recordAuditLog('ADMIN_UNVERIFIED_EMAIL', decodedEmail, 'BLOCKED', 'Email must be verified before granting admin claim', undefined, clientIp);
      return res.status(403).json({
        code: 'auth/email-not-verified',
        error: 'Email verification is required before admin access can be granted. Please verify your email address and try again.'
      });
    }

    let claimGranted = decoded.admin === true;
    if (!claimGranted) {
      try {
        await getFirebaseAdminAuth().setCustomUserClaims(decoded.uid, {
          ...(decoded.claims || {}),
          admin: true
        });
        claimGranted = true;
        recordAuditLog('ADMIN_CLAIM_GRANTED', decodedEmail, 'SUCCESS', 'Firebase custom claim admin: true granted via Admin SDK', 'admin', clientIp);
      } catch (claimErr: any) {
        console.error('[FirebaseAdmin] setCustomUserClaims failed:', claimErr?.message || claimErr);
        recordAuditLog('ADMIN_CLAIM_ERROR', decodedEmail, 'FAILED', `Failed to set custom claim via Admin SDK: ${claimErr?.message || 'unknown error'}`, 'admin', clientIp);
        return res.status(503).json({
          code: 'auth/admin-claim-unavailable',
          error: 'Server could not assign Firebase admin custom claim. Ensure Firebase Admin SDK credentials are configured.'
        });
      }
    }

    let adminUser = usersDatabase.find(u => u.id === decoded.uid || u.email.toLowerCase() === AUTHORIZED_ADMIN_EMAIL);
    if (!adminUser) {
      adminUser = {
        id: decoded.uid,
        name: decoded.name || 'Platform Administrator',
        email: AUTHORIZED_ADMIN_EMAIL,
        phone: '',
        role: 'admin',
        passwordHash: '',
        passwordSalt: '',
        adminLevel: 'Super Administrator',
        designation: 'National Platform Administrator',
        isVerified: true,
        verificationStatus: 'verified',
        verificationEvidence: 'Firebase Custom Claim (admin: true) Verified',
        status: 'active',
        createdAt: new Date().toISOString(),
        lastLoginAt: new Date().toISOString(),
        photoUrl: decoded.picture || 'https://images.unsplash.com/photo-1472099645785-5658abf4ff4e?auto=format&fit=crop&w=400&q=80',
        location: 'New Delhi, India'
      };
      usersDatabase.push(adminUser);
    } else {
      adminUser.role = 'admin';
      adminUser.lastLoginAt = new Date().toISOString();
    }

    const token = generateSessionToken();
    sessions.set(token, {
      token,
      userId: adminUser.id,
      createdAt: Date.now(),
      expiresAt: Date.now() + 12 * 60 * 60 * 1000
    });

    recordAuditLog('ADMIN_LOGIN_SUCCESS', AUTHORIZED_ADMIN_EMAIL, 'SUCCESS', 'Verified admin authenticated via custom claims', 'admin', clientIp);
    saveStore();

    return res.json({
      success: true,
      claimGranted,
      token,
      user: sanitizeUser(adminUser),
      role: 'admin'
    });
  } catch (err: any) {
    console.error('Admin verification error:', err);
    return res.status(401).json({
      code: 'auth/invalid-credential',
      error: err?.message || 'Admin authentication failed.'
    });
  }
});

// ------------------------------------------
// UNIFIED MODERN OTP AUTHENTICATION SYSTEM
// ------------------------------------------

// 1. Dispatch 6-digit OTP (Mobile SMS or Email)
app.post('/api/auth/otp/send', async (req: Request, res: Response) => {
  try {
    const { identifier, type } = req.body;
    const clientIp = req.ip || req.socket.remoteAddress || '127.0.0.1';

    if (!identifier) {
      return res.status(400).json({ error: 'Please enter your Mobile Number or Email Address.' });
    }

    const cleanInput = String(identifier).trim();
    let cleanKey = '';
    let validatedType: 'email' | 'mobile' = type;

    if (type === 'email' || (!type && cleanInput.includes('@'))) {
      validatedType = 'email';
      const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      if (!emailRegex.test(cleanInput)) {
        return res.status(400).json({ error: 'Please enter a valid email address (e.g. name@example.com).' });
      }
      cleanKey = cleanInput.toLowerCase();
    } else {
      validatedType = 'mobile';
      const digits = cleanInput.replace(/[^0-9]/g, '').slice(-10);
      if (digits.length !== 10) {
        return res.status(400).json({ error: 'Please enter a valid 10-digit Indian mobile number.' });
      }
      cleanKey = digits;
    }

    // Check Lockout
    const attemptRecord = loginAttempts.get(cleanKey);
    if (attemptRecord && attemptRecord.lockedUntil && attemptRecord.lockedUntil > Date.now()) {
      const remainingSeconds = Math.ceil((attemptRecord.lockedUntil - Date.now()) / 1000);
      return res.status(429).json({
        error: `Account temporarily locked due to too many failed attempts. Please wait ${remainingSeconds} seconds.`,
        locked: true,
        remainingSeconds
      });
    }

    // Cooldown check (60 seconds)
    const existingOtp = otpStore.get(cleanKey);
    if (existingOtp && Date.now() - existingOtp.lastSentAt < OTP_RESEND_COOLDOWN_MS) {
      const waitSeconds = Math.ceil((OTP_RESEND_COOLDOWN_MS - (Date.now() - existingOtp.lastSentAt)) / 1000);
      return res.status(429).json({
        error: `Please wait ${waitSeconds}s before requesting a new OTP.`,
        waitSeconds
      });
    }

    // Check if user already exists
    const existingUser = usersDatabase.find(u => 
      (validatedType === 'email' && u.email.toLowerCase() === cleanKey) ||
      (validatedType === 'mobile' && normalizePhone(u.phone) === cleanKey)
    );

    const isNewUser = !existingUser;

    if (existingUser && existingUser.status === 'suspended') {
      return res.status(403).json({ error: 'This account has been suspended by an administrator. Please contact support.' });
    }

    if (validatedType === 'mobile' && !isSmsConfigured()) {
      return res.status(503).json({
        error: 'SMS OTP gateway is not configured on this server. Please use Email Sign-In or Firebase Phone Auth.'
      });
    }
    if (validatedType === 'email' && !isEmailConfigured()) {
      return res.status(503).json({
        error: 'Email OTP delivery (SMTP) is not configured on this server.'
      });
    }

    // Generate secure 6-digit cryptographic OTP
    const otpCode = generateOTP();
    const otpHash = hashOtp(otpCode);

    if (validatedType === 'email') {
      const delivery = await sendEmailOtp(cleanKey, otpCode);
      if (!delivery.delivered) {
        return res.status(503).json({
          error: 'Failed to send Email OTP. SMTP delivery error.'
        });
      }
    }

    const record: OtpRecord = {
      hash: otpHash,
      identifier: cleanKey,
      expiresAt: Date.now() + OTP_EXPIRY_MS,
      lastSentAt: Date.now(),
      attempts: 0,
      payload: {
        type: validatedType,
        identifier: cleanKey,
        isNewUser,
        userId: existingUser?.id,
        userRole: existingUser?.role || 'student'
      }
    };

    otpStore.set(cleanKey, record);

    const contactLabel = validatedType === 'mobile' ? `+91 ${cleanKey}` : cleanKey;
    recordAuditLog('OTP_SENT', cleanKey, 'SUCCESS', `6-digit OTP dispatched to ${contactLabel} (isNewUser: ${isNewUser})`, existingUser?.role, clientIp);

    return res.json({
      success: true,
      message: validatedType === 'mobile' 
        ? `6-digit SMS OTP dispatched to +91 ${cleanKey}` 
        : `6-digit verification code sent to ${cleanKey}. Please check your inbox.`,
      isNewUser,
      identifier: cleanKey,
      type: validatedType,
      cooldownSeconds: 60
    });
  } catch (error: any) {
    console.error('OTP Send Error:', error);
    return res.status(500).json({ error: 'Failed to send OTP. Please try again.' });
  }
});

// 2. Verify 6-digit OTP
app.post('/api/auth/otp/verify', (req: Request, res: Response) => {
  try {
    const { identifier, otp, type, rememberMe } = req.body;
    const clientIp = req.ip || req.socket.remoteAddress || '127.0.0.1';

    if (!identifier || !otp) {
      return res.status(400).json({ error: 'Contact detail and 6-digit OTP are required.' });
    }

    const cleanInput = String(identifier).trim();
    const cleanKey = (type === 'email' || cleanInput.includes('@')) 
      ? cleanInput.toLowerCase() 
      : cleanInput.replace(/[^0-9]/g, '').slice(-10);

    const record = otpStore.get(cleanKey);
    if (!record) {
      return res.status(400).json({ error: 'No active OTP verification session found. Please request a new OTP.' });
    }

    if (Date.now() > record.expiresAt) {
      otpStore.delete(cleanKey);
      return res.status(400).json({ error: 'This OTP has expired. Please request a new OTP.' });
    }

    const cleanOtp = String(otp).trim();
    const inputHash = hashOtp(cleanOtp);
    let isValidOtp = false;
    try {
      if (record.hash) {
        isValidOtp = crypto.timingSafeEqual(
          Buffer.from(inputHash, 'hex'),
          Buffer.from(record.hash, 'hex')
        );
      } else if (record.code) {
        isValidOtp = record.code === cleanOtp;
      }
    } catch {
      isValidOtp = false;
    }

    if (!isValidOtp) {
      record.attempts = (record.attempts || 0) + 1;
      if (record.attempts >= 4) {
        otpStore.delete(cleanKey);
        recordAuditLog('OTP_FAILED', cleanKey, 'FAILED', 'Max OTP verification attempts exceeded', undefined, clientIp);
        return res.status(400).json({ error: 'Maximum incorrect OTP attempts exceeded. Please request a new OTP.' });
      }
      return res.status(400).json({ 
        error: `Incorrect OTP code. ${4 - record.attempts} attempts remaining.` 
      });
    }

    // OTP Verified! Clear the OTP
    otpStore.delete(cleanKey);
    loginAttempts.delete(cleanKey);

    const isNewUser = Boolean(record.payload?.isNewUser);

    if (isNewUser) {
      const registrationToken = 'reg-' + crypto.randomBytes(24).toString('hex');
      registrationSessions.set(registrationToken, {
        token: registrationToken,
        identifier: cleanKey,
        type: record.payload?.type || (cleanKey.includes('@') ? 'email' : 'mobile'),
        expiresAt: Date.now() + 30 * 60 * 1000
      });

      recordAuditLog('OTP_VERIFIED_NEW_USER', cleanKey, 'SUCCESS', 'New user OTP verified, awaiting profile registration', undefined, clientIp);

      return res.json({
        success: true,
        isNewUser: true,
        registrationToken,
        identifier: cleanKey,
        type: record.payload?.type,
        message: 'OTP verified successfully! Please complete your registration.'
      });
    }

    // Existing User: Sign in immediately
    const user = usersDatabase.find(u => 
      u.id === record.payload?.userId || 
      u.email.toLowerCase() === cleanKey || 
      normalizePhone(u.phone) === cleanKey
    );

    if (!user) {
      return res.status(404).json({ error: 'Account not found.' });
    }

    user.lastLoginAt = new Date().toISOString();

    const token = generateSessionToken();
    const sessionDuration = rememberMe ? 30 * 24 * 60 * 60 * 1000 : 24 * 60 * 60 * 1000;
    sessions.set(token, {
      token,
      userId: user.id,
      createdAt: Date.now(),
      expiresAt: Date.now() + sessionDuration
    });

    recordAuditLog('LOGIN_OTP_SUCCESS', cleanKey, 'SUCCESS', `User ${user.name} logged in via OTP`, user.role, clientIp);
    saveStore();

    return res.json({
      success: true,
      isNewUser: false,
      token,
      user: sanitizeUser(user),
      role: user.role,
      message: `Welcome back, ${user.name}!`
    });
  } catch (error: any) {
    console.error('OTP Verify Error:', error);
    return res.status(500).json({ error: 'Failed to verify OTP. Please try again.' });
  }
});

// 3. Resend OTP with 60s cooldown
app.post('/api/auth/otp/resend', async (req: Request, res: Response) => {
  try {
    const { identifier, type } = req.body;
    if (!identifier) {
      return res.status(400).json({ error: 'Identifier is required.' });
    }

    const cleanInput = String(identifier).trim();
    const cleanKey = (type === 'email' || cleanInput.includes('@')) 
      ? cleanInput.toLowerCase() 
      : cleanInput.replace(/[^0-9]/g, '').slice(-10);

    const record = otpStore.get(cleanKey);
    if (!record) {
      return res.status(400).json({ error: 'No active OTP session found. Please enter your mobile or email again.' });
    }

    const timeSinceLast = Date.now() - record.lastSentAt;
    if (timeSinceLast < OTP_RESEND_COOLDOWN_MS) {
      const waitSeconds = Math.ceil((OTP_RESEND_COOLDOWN_MS - timeSinceLast) / 1000);
      return res.status(429).json({ error: `Please wait ${waitSeconds}s before requesting a new OTP.`, waitSeconds });
    }

    const isEmail = record.payload?.type === 'email' || cleanKey.includes('@');
    if (!isEmail && !isSmsConfigured()) {
      return res.status(503).json({ error: 'SMS OTP gateway is not configured on this server.' });
    }
    if (isEmail && !isEmailConfigured()) {
      return res.status(503).json({ error: 'Email OTP delivery (SMTP) is not configured on this server.' });
    }

    const newCode = generateOTP();
    if (isEmail) {
      const delivery = await sendEmailOtp(cleanKey, newCode);
      if (!delivery.delivered) {
        return res.status(503).json({ error: 'Failed to resend Email OTP.' });
      }
    }

    record.hash = hashOtp(newCode);
    record.expiresAt = Date.now() + OTP_EXPIRY_MS;
    record.lastSentAt = Date.now();
    record.attempts = 0;

    recordAuditLog('OTP_RESENT', cleanKey, 'SUCCESS', 'Fresh 6-digit OTP re-dispatched');

    return res.json({
      success: true,
      message: `Fresh 6-digit OTP sent to ${cleanInput}.`,
      cooldownSeconds: 60
    });
  } catch (error: any) {
    console.error('Resend OTP error:', error);
    return res.status(500).json({ error: 'Failed to resend OTP.' });
  }
});

// 4. Complete Registration for New User after OTP
app.post('/api/auth/otp/register-complete', async (req: Request, res: Response) => {
  try {
    const {
      registrationToken,
      idToken,
      name,
      email,
      phone,
      educationLevel,
      skills,
      interests,
      role = 'student',
      college,
      course,
      age,
      location,
      preferredRoles
    } = req.body;
    const clientIp = req.ip || req.socket.remoteAddress || '127.0.0.1';

    let verifiedUid: string | null = null;
    if (idToken) {
      try {
        const decoded = await verifyFirebaseIdToken(idToken);
        verifiedUid = decoded.uid || decoded.sub || null;
      } catch {
        return res.status(401).json({ error: 'Invalid or expired Firebase authentication token.' });
      }
    }

    const regSession = registrationToken ? registrationSessions.get(registrationToken) : null;

    if (!verifiedUid) {
      if (!registrationToken) {
        return res.status(400).json({ error: 'Registration session expired. Please verify OTP again.' });
      }
      if (!regSession || Date.now() > regSession.expiresAt) {
        return res.status(400).json({ error: 'Registration session expired. Please request a new OTP.' });
      }
    }

    if (!name || !name.trim()) {
      return res.status(400).json({ error: 'Full Name is required.' });
    }

    const cleanEmail = email
      ? String(email).trim().toLowerCase()
      : (regSession?.type === 'email' ? regSession.identifier : '');
    const cleanPhone = phone
      ? normalizePhone(String(phone))
      : (regSession?.type === 'mobile' ? regSession.identifier : '');

    if (!cleanEmail || !cleanEmail.includes('@')) {
      return res.status(400).json({ error: 'Please enter a valid email address.' });
    }
    if (cleanPhone && cleanPhone.length !== 10) {
      return res.status(400).json({ error: 'Please enter a valid 10-digit Indian mobile number.' });
    }

    if (role !== 'student' && role !== 'recruiter' && role !== 'experienced') {
      return res.status(403).json({ code: 'auth/unauthorized-role', error: 'Unauthorized role selection.' });
    }

    const dummyPass = crypto.randomBytes(16).toString('hex');
    const { hash, salt } = hashPassword(dummyPass);
    const newUserId = verifiedUid || `usr-${Date.now()}`;

    const existingUser = usersDatabase.find(u => u.id === newUserId || (cleanEmail && u.email.toLowerCase() === cleanEmail));
    if (existingUser) {
      existingUser.name = name.trim();
      existingUser.email = cleanEmail;
      if (cleanPhone) existingUser.phone = cleanPhone;
      existingUser.college = college?.trim() || existingUser.college;
      existingUser.course = course?.trim() || educationLevel || existingUser.course;
      existingUser.education = educationLevel || existingUser.education;
      existingUser.institution = college?.trim() || existingUser.institution;
      if (existingUser.role !== 'admin') {
        existingUser.role = role;
      }
      existingUser.location = location?.trim() || existingUser.location;
      existingUser.age = age ? Number(age) : existingUser.age;
      existingUser.lastLoginAt = new Date().toISOString();
      if (Array.isArray(skills)) existingUser.skills = skills;
      if (Array.isArray(interests)) existingUser.interests = interests;
      if (Array.isArray(preferredRoles)) existingUser.preferredRoles = preferredRoles;

      if (registrationToken) registrationSessions.delete(registrationToken);
      const token = generateSessionToken();
      sessions.set(token, {
        token,
        userId: existingUser.id,
        createdAt: Date.now(),
        expiresAt: Date.now() + 30 * 24 * 60 * 60 * 1000
      });
      saveStore();

      return res.json({
        success: true,
        token,
        user: sanitizeUser(existingUser),
        role: existingUser.role,
        message: `Welcome to YuvaMitraa, ${existingUser.name}! Your account is now active.`
      });
    }

    const parsedSkills = Array.isArray(skills) ? skills : (typeof skills === 'string' ? skills.split(',').map((s: string) => s.trim()).filter(Boolean) : []);
    const parsedInterests = Array.isArray(interests) ? interests : (typeof interests === 'string' ? interests.split(',').map((i: string) => i.trim()).filter(Boolean) : []);
    const parsedPreferredRoles = Array.isArray(preferredRoles) ? preferredRoles : (typeof preferredRoles === 'string' ? preferredRoles.split(',').map((r: string) => r.trim()).filter(Boolean) : []);

    const newUser: UserRecord = {
      id: newUserId,
      name: name.trim(),
      email: cleanEmail,
      phone: cleanPhone,
      role,
      passwordHash: hash,
      passwordSalt: salt,
      college: college?.trim() || '',
      course: course?.trim() || educationLevel || '',
      studyYear: '',
      education: educationLevel || '',
      institution: college?.trim() || '',
      isVerified: true,
      status: 'active',
      createdAt: new Date().toISOString(),
      lastLoginAt: new Date().toISOString(),
      photoUrl: '',
      skills: parsedSkills,
      interests: parsedInterests,
      age: age ? Number(age) : undefined,
      location: location?.trim() || 'India',
      preferredRoles: parsedPreferredRoles,
      enrolledCourses: [],
      savedJobIds: [],
      badges: ['New Explorer'],
      streakDays: 0,
      xpPoints: 0
    };

    usersDatabase.push(newUser);
    if (registrationToken) registrationSessions.delete(registrationToken);

    const token = generateSessionToken();
    sessions.set(token, {
      token,
      userId: newUser.id,
      createdAt: Date.now(),
      expiresAt: Date.now() + 30 * 24 * 60 * 60 * 1000
    });

    recordAuditLog('NEW_USER_REGISTERED', cleanEmail, 'SUCCESS', `Registered profile for ${newUser.name} (${newUser.role})`, newUser.role, clientIp);
    saveStore();

    return res.json({
      success: true,
      token,
      user: sanitizeUser(newUser),
      role: newUser.role,
      message: `Welcome to YuvaMitraa, ${newUser.name}! Your account is now active.`
    });
  } catch (error: any) {
    console.error('Registration Complete Error:', error);
    return res.status(500).json({ error: 'Failed to complete registration.' });
  }
});

// 2. Registration Step 1: Initiate & Send OTP (Duplicate check + fields)
app.post('/api/auth/register-init', async (req: Request, res: Response) => {
  try {
    const { name, email, mobile, password, role = 'student', college, course, studyYear, companyName, designation } = req.body;
    const clientIp = req.ip || req.socket.remoteAddress || '127.0.0.1';

    if (!name || !email || !mobile || !password) {
      return res.status(400).json({ error: 'Full name, email, mobile number, and password are required.' });
    }

    if (password.length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters long.' });
    }

    if (!isEmailConfigured()) {
      return res.status(503).json({
        error: 'Email OTP delivery (SMTP) is not configured on this server. Please register directly with Email & Password.'
      });
    }

    const cleanEmail = String(email).trim().toLowerCase();
    const cleanPhone = normalizePhone(String(mobile));

    if (cleanPhone.length !== 10) {
      return res.status(400).json({ error: 'Please enter a valid 10-digit Indian mobile number.' });
    }

    const existingEmail = usersDatabase.find(u => u.email.toLowerCase() === cleanEmail);
    if (existingEmail) {
      return res.status(409).json({ error: 'An account is already registered with this email address. Please sign in instead.' });
    }

    const existingPhone = usersDatabase.find(u => u.phone && normalizePhone(u.phone) === cleanPhone);
    if (existingPhone) {
      return res.status(409).json({ error: 'An account is already registered with this mobile number. Please sign in instead.' });
    }

    const existingOtp = otpStore.get(cleanEmail);
    if (existingOtp && Date.now() - existingOtp.lastSentAt < OTP_RESEND_COOLDOWN_MS) {
      const waitSeconds = Math.ceil((OTP_RESEND_COOLDOWN_MS - (Date.now() - existingOtp.lastSentAt)) / 1000);
      return res.status(429).json({ error: `Please wait ${waitSeconds}s before requesting a new OTP.`, waitSeconds });
    }

    if (role !== 'student' && role !== 'recruiter' && role !== 'experienced') {
      return res.status(403).json({ code: 'auth/unauthorized-role', error: 'Unauthorized role selection.' });
    }

    const otpCode = generateOTP();
    const delivery = await sendEmailOtp(cleanEmail, otpCode);
    if (!delivery.delivered) {
      return res.status(503).json({ error: 'Failed to dispatch verification OTP via email. Check SMTP configuration.' });
    }

    const payload = {
      name: name.trim(),
      email: cleanEmail,
      phone: cleanPhone,
      password,
      role: role as 'student' | 'recruiter' | 'experienced',
      college: college?.trim() || '',
      course: course?.trim() || '',
      studyYear: studyYear?.trim() || '',
      companyName: companyName?.trim() || '',
      designation: designation?.trim() || '',
    };

    const record: OtpRecord = {
      hash: hashOtp(otpCode),
      identifier: cleanEmail,
      expiresAt: Date.now() + OTP_EXPIRY_MS,
      lastSentAt: Date.now(),
      attempts: 0,
      payload
    };

    otpStore.set(cleanEmail, record);
    otpStore.set(cleanPhone, record);

    recordAuditLog('OTP_SENT', cleanEmail, 'SUCCESS', `Registration OTP generated for ${role}`, role, clientIp);

    return res.json({
      success: true,
      message: `Verification code sent to ${cleanEmail}.`,
      resendCooldown: 60,
      expiresInMinutes: 5
    });
  } catch (error: any) {
    console.error('Registration init error:', error);
    return res.status(500).json({ error: 'Failed to initiate registration' });
  }
});

// 3. Registration Step 2: Verify OTP & Create Account
app.post('/api/auth/verify-registration-otp', (req: Request, res: Response) => {
  try {
    const { identifier, otp } = req.body;
    const clientIp = req.ip || req.socket.remoteAddress || '127.0.0.1';

    if (!identifier || !otp) {
      return res.status(400).json({ error: 'Identifier and 6-digit OTP are required.' });
    }

    const cleanKey = String(identifier).trim().toLowerCase();
    const cleanPhone = normalizePhone(cleanKey);

    const record = otpStore.get(cleanKey) || (cleanPhone.length === 10 ? otpStore.get(cleanPhone) : undefined);
    if (!record || !record.payload?.password) {
      return res.status(400).json({ error: 'No active OTP verification session found. Please register again.' });
    }

    if (Date.now() > record.expiresAt) {
      otpStore.delete(cleanKey);
      return res.status(400).json({ error: 'OTP has expired. Please request a new one.' });
    }

    const cleanOtp = String(otp).trim();
    const inputHash = hashOtp(cleanOtp);
    let isValidOtp = false;
    try {
      if (record.hash) {
        isValidOtp = crypto.timingSafeEqual(Buffer.from(inputHash, 'hex'), Buffer.from(record.hash, 'hex'));
      }
    } catch {
      isValidOtp = false;
    }

    if (!isValidOtp) {
      record.attempts = (record.attempts || 0) + 1;
      if (record.attempts >= 4) {
        otpStore.delete(cleanKey);
        recordAuditLog('OTP_FAILED', cleanKey, 'FAILED', 'Max OTP attempts reached', undefined, clientIp);
        return res.status(400).json({ error: 'Maximum incorrect OTP attempts exceeded. Please register again.' });
      }
      return res.status(400).json({ error: `Incorrect OTP code. ${4 - record.attempts} attempts remaining.` });
    }

    const p = record.payload;
    const { hash, salt } = hashPassword(p.password);
    const newUserId = `usr-${Date.now()}`;

    const newUser: UserRecord = {
      id: newUserId,
      name: p.name,
      email: p.email,
      phone: p.phone,
      role: p.role,
      passwordHash: hash,
      passwordSalt: salt,
      college: p.college,
      course: p.course,
      studyYear: p.studyYear,
      companyName: p.companyName,
      designation: p.designation,
      isVerified: p.role !== 'recruiter',
      verificationStatus: p.role === 'recruiter' ? 'pending' : 'verified',
      status: 'active',
      createdAt: new Date().toISOString(),
      lastLoginAt: new Date().toISOString(),
      photoUrl: '',
      education: p.role === 'student' && p.course ? `${p.course}${p.studyYear ? ` (${p.studyYear})` : ''}` : '',
      institution: p.role === 'student' ? p.college : p.companyName,
      location: 'India',
      skills: [],
      interests: [],
      preferredRoles: [],
      enrolledCourses: [],
      savedJobIds: [],
      badges: ['New Explorer'],
      streakDays: 0,
      xpPoints: 0
    };

    usersDatabase.push(newUser);
    otpStore.delete(cleanKey);
    if (p.phone) otpStore.delete(p.phone);

    const token = generateSessionToken();
    sessions.set(token, {
      token,
      userId: newUser.id,
      createdAt: Date.now(),
      expiresAt: Date.now() + 30 * 24 * 60 * 60 * 1000
    });

    recordAuditLog('USER_REGISTERED', p.email, 'SUCCESS', `New ${p.role} account created and verified`, p.role, clientIp);
    saveStore();

    return res.json({
      success: true,
      message: 'Account verified and created successfully!',
      token,
      user: sanitizeUser(newUser),
      role: newUser.role
    });
  } catch (error: any) {
    console.error('Verify registration OTP error:', error);
    return res.status(500).json({ error: 'Failed to verify registration OTP' });
  }
});

// 4. Resend OTP with 60s Cooldown
app.post('/api/auth/resend-otp', async (req: Request, res: Response) => {
  try {
    const { identifier } = req.body;
    if (!identifier) {
      return res.status(400).json({ error: 'Identifier is required.' });
    }

    const cleanKey = String(identifier).trim().toLowerCase();
    const cleanPhone = normalizePhone(cleanKey);

    const record = otpStore.get(cleanKey) || (cleanPhone.length === 10 ? otpStore.get(cleanPhone) : undefined);
    if (!record) {
      return res.status(400).json({ error: 'No active verification session. Please initiate the request again.' });
    }

    if (!isEmailConfigured()) {
      return res.status(503).json({ error: 'Email OTP delivery (SMTP) is not configured on this server.' });
    }

    const timeSinceLast = Date.now() - record.lastSentAt;
    if (timeSinceLast < OTP_RESEND_COOLDOWN_MS) {
      const waitSeconds = Math.ceil((OTP_RESEND_COOLDOWN_MS - timeSinceLast) / 1000);
      return res.status(429).json({ error: `Please wait ${waitSeconds}s before requesting a new OTP.`, waitSeconds });
    }

    const newCode = generateOTP();
    const delivery = await sendEmailOtp(record.identifier, newCode);
    if (!delivery.delivered) {
      return res.status(503).json({ error: 'Failed to resend Email OTP.' });
    }

    record.hash = hashOtp(newCode);
    record.expiresAt = Date.now() + OTP_EXPIRY_MS;
    record.lastSentAt = Date.now();
    record.attempts = 0;

    recordAuditLog('OTP_RESENT', cleanKey, 'SUCCESS', 'New OTP code issued');

    return res.json({
      success: true,
      message: `Fresh verification OTP sent to ${cleanKey}.`,
      resendCooldown: 60
    });
  } catch (error: any) {
    console.error('Resend OTP error:', error);
    return res.status(500).json({ error: 'Failed to resend OTP' });
  }
});

// 5. Forgot Password: Step 1 (Initiate Reset OTP)
app.post('/api/auth/forgot-password-init', async (req: Request, res: Response) => {
  try {
    const { identifier } = req.body;
    if (!identifier) {
      return res.status(400).json({ error: 'Email or Mobile number is required.' });
    }

    if (!isEmailConfigured()) {
      return res.status(503).json({ error: 'Email OTP delivery (SMTP) is not configured on this server. Please use Firebase Forgot Password.' });
    }

    const cleanKey = String(identifier).trim().toLowerCase();
    const cleanPhone = normalizePhone(cleanKey);

    const user = usersDatabase.find(u =>
      u.email.toLowerCase() === cleanKey ||
      (cleanPhone.length === 10 && normalizePhone(u.phone) === cleanPhone)
    );

    if (!user) {
      return res.status(404).json({ error: 'No account registered with this email or mobile number.' });
    }

    const otpCode = generateOTP();
    const delivery = await sendEmailOtp(user.email, otpCode);
    if (!delivery.delivered) {
      return res.status(503).json({ error: 'Failed to send password reset OTP email.' });
    }

    const record: OtpRecord = {
      hash: hashOtp(otpCode),
      identifier: user.email,
      expiresAt: Date.now() + OTP_EXPIRY_MS,
      lastSentAt: Date.now(),
      attempts: 0,
      payload: { userId: user.id, email: user.email }
    };

    otpStore.set(user.email.toLowerCase(), record);
    if (user.phone) otpStore.set(normalizePhone(user.phone), record);

    recordAuditLog('PASSWORD_RESET_INIT', user.email, 'SUCCESS', 'Password reset OTP issued', user.role);
    const maskedEmail = user.email.replace(/^(.)(.*)(@.*)$/, (_m, a, b, c) => `${a}${'*'.repeat(Math.min(5, b.length))}${c}`);

    return res.json({
      success: true,
      message: `Password reset OTP sent to ${maskedEmail}.`,
      resendCooldown: 60,
      identifier: maskedEmail
    });
  } catch (error: any) {
    console.error('Forgot password init error:', error);
    return res.status(500).json({ error: 'Failed to initiate password reset' });
  }
});

// 6. Forgot Password: Step 2 (Verify OTP & Set New Password)
app.post('/api/auth/reset-password', (req: Request, res: Response) => {
  try {
    const { identifier, otp, newPassword } = req.body;
    if (!identifier || !otp || !newPassword) {
      return res.status(400).json({ error: 'Identifier, OTP, and new password are required.' });
    }

    if (newPassword.length < 6) {
      return res.status(400).json({ error: 'New password must be at least 6 characters long.' });
    }

    const cleanKey = String(identifier).trim().toLowerCase();
    const cleanPhone = normalizePhone(cleanKey);

    const record = otpStore.get(cleanKey) || (cleanPhone.length === 10 ? otpStore.get(cleanPhone) : undefined);
    if (!record) {
      return res.status(400).json({ error: 'No active password reset request. Please try again.' });
    }

    if (Date.now() > record.expiresAt) {
      otpStore.delete(cleanKey);
      return res.status(400).json({ error: 'OTP has expired. Please request a new password reset.' });
    }

    const cleanOtp = String(otp).trim();
    const inputHash = hashOtp(cleanOtp);
    let isValidOtp = false;
    try {
      if (record.hash) {
        isValidOtp = crypto.timingSafeEqual(Buffer.from(inputHash, 'hex'), Buffer.from(record.hash, 'hex'));
      }
    } catch {
      isValidOtp = false;
    }

    if (!isValidOtp) {
      record.attempts = (record.attempts || 0) + 1;
      if (record.attempts >= 4) {
        otpStore.delete(cleanKey);
        return res.status(400).json({ error: 'Maximum incorrect OTP attempts exceeded. Please request a new reset.' });
      }
      return res.status(400).json({ error: 'Invalid OTP code. Please check and try again.' });
    }

    const user = usersDatabase.find(u => u.id === record.payload?.userId || u.email.toLowerCase() === cleanKey);
    if (!user) {
      return res.status(404).json({ error: 'User account not found.' });
    }

    const { hash, salt } = hashPassword(newPassword);
    user.passwordHash = hash;
    user.passwordSalt = salt;

    otpStore.delete(cleanKey);
    if (user.phone) otpStore.delete(normalizePhone(user.phone));
    loginAttempts.delete(cleanKey);

    for (const [token, sess] of sessions.entries()) {
      if (sess.userId === user.id) {
        sessions.delete(token);
      }
    }

    recordAuditLog('PASSWORD_RESET_SUCCESS', user.email, 'SUCCESS', 'Password updated successfully', user.role);
    saveStore();

    return res.json({
      success: true,
      message: 'Password reset successful! You can now sign in with your new password.'
    });
  } catch (error: any) {
    console.error('Reset password error:', error);
    return res.status(500).json({ error: 'Failed to reset password' });
  }
});

// 7. Google Sign-In (Requires verified token)
app.post('/api/auth/google', async (req: Request, res: Response) => {
  try {
    const authHeader = req.headers.authorization;
    const rawIdToken = authHeader?.startsWith('Bearer ') ? authHeader.split(' ')[1] : req.body.idToken;
    const { oauthAccessToken, photoUrl } = req.body;

    let cleanEmail = '';
    let verifiedName = '';
    let verifiedPhoto = photoUrl || '';

    if (rawIdToken) {
      try {
        const decoded = await verifyFirebaseIdToken(rawIdToken);
        cleanEmail = String(decoded.email || '').trim().toLowerCase();
        verifiedName = decoded.name || '';
        verifiedPhoto = verifiedPhoto || decoded.picture || '';
      } catch {
        return res.status(401).json({ error: 'Invalid or expired Firebase token.' });
      }
    } else if (oauthAccessToken) {
      const infoRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
        headers: { Authorization: `Bearer ${oauthAccessToken}` }
      });
      if (!infoRes.ok) {
        return res.status(401).json({ error: 'Invalid or expired Google OAuth token.' });
      }
      const info = await infoRes.json() as Record<string, any>;
      cleanEmail = String(info.email || '').trim().toLowerCase();
      verifiedName = info.name || '';
      verifiedPhoto = verifiedPhoto || info.picture || '';
    } else {
      return res.status(401).json({ error: 'Verified Firebase ID token or Google OAuth access token is required.' });
    }

    if (!cleanEmail) {
      return res.status(400).json({ error: 'Verified Google email is required.' });
    }

    let user = usersDatabase.find(u => u.email.toLowerCase() === cleanEmail);

    if (!user) {
      const autoHashed = hashPassword(crypto.randomBytes(16).toString('hex'));
      user = {
        id: `usr-g-${Date.now()}`,
        name: verifiedName || 'Google User',
        email: cleanEmail,
        phone: '',
        role: 'student',
        passwordHash: autoHashed.hash,
        passwordSalt: autoHashed.salt,
        college: '',
        course: '',
        studyYear: '',
        education: '',
        institution: '',
        isVerified: true,
        status: 'active',
        createdAt: new Date().toISOString(),
        lastLoginAt: new Date().toISOString(),
        photoUrl: verifiedPhoto,
        skills: [],
        interests: [],
        preferredRoles: [],
        enrolledCourses: [],
        savedJobIds: [],
        badges: [],
        streakDays: 0,
        xpPoints: 0,
        location: 'India'
      };
      usersDatabase.push(user);
      recordAuditLog('GOOGLE_SIGNUP', cleanEmail, 'SUCCESS', 'New user registered via Google Sign-In', 'student');
    } else {
      if (user.role === 'admin' || user.role === 'college') {
        return res.status(403).json({
          code: 'auth/unauthorized-role',
          error: 'Unauthorized role for public sign-in.'
        });
      }
      user.lastLoginAt = new Date().toISOString();
      recordAuditLog('GOOGLE_LOGIN', cleanEmail, 'SUCCESS', 'Google Sign-In session authenticated', user.role);
    }

    const token = generateSessionToken();
    sessions.set(token, {
      token,
      userId: user.id,
      createdAt: Date.now(),
      expiresAt: Date.now() + 30 * 24 * 60 * 60 * 1000
    });
    saveStore();

    return res.json({
      success: true,
      token,
      user: sanitizeUser(user),
      role: user.role
    });
  } catch (error: any) {
    console.error('Google sign-in error:', error);
    return res.status(500).json({ error: 'Failed to process Google Sign-In' });
  }
});

// 8. Session Validation & Current User (`/api/auth/me`)
app.get('/api/auth/me', async (req: Request, res: Response) => {
  try {
    const user = await authenticateRequest(req);
    if (!user) {
      return res.status(401).json({ error: 'Session expired or invalid. Please sign in again.' });
    }
    return res.json({
      success: true,
      user: sanitizeUser(user),
      role: user.role,
      initialData: buildUserInitialData(user)
    });
  } catch (error: any) {
    return res.status(500).json({ error: 'Session verification failed' });
  }
});

// 9. Logout Single Session
app.post('/api/auth/logout', (req: Request, res: Response) => {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.split(' ')[1];
    sessions.delete(token);
    saveStore();
  }
  return res.json({ success: true, message: 'Logged out successfully.' });
});

// 10. Logout From All Devices / Sessions
app.post('/api/auth/logout-all', async (req: Request, res: Response) => {
  const user = await authenticateRequest(req);
  if (!user) return res.status(401).json({ error: 'Authentication token required.' });
  for (const [token, s] of sessions.entries()) {
    if (s.userId === user.id) {
      sessions.delete(token);
    }
  }
  recordAuditLog('LOGOUT_ALL', user.id, 'SUCCESS', 'User logged out from all active sessions/devices');
  saveStore();
  return res.json({ success: true, message: 'Logged out from all devices successfully.' });
});

// 11. Delete Account Permanently
app.delete('/api/user/account', async (req: Request, res: Response) => {
  const user = await authenticateRequest(req);
  if (!user) return res.status(401).json({ error: 'Authentication token required.' });

  const userIndex = usersDatabase.findIndex(u => u.id === user.id);
  if (userIndex !== -1) {
    const [deleted] = usersDatabase.splice(userIndex, 1);
    recordAuditLog('ACCOUNT_DELETED', deleted.email, 'SUCCESS', `User account ${deleted.name} (${deleted.id}) permanently deleted`);
  }

  for (const [token, s] of sessions.entries()) {
    if (s.userId === user.id) {
      sessions.delete(token);
    }
  }
  for (let i = certificatesDatabase.length - 1; i >= 0; i--) {
    if (certificatesDatabase[i].userId === user.id) certificatesDatabase.splice(i, 1);
  }
  for (let i = applicationsDatabase.length - 1; i >= 0; i--) {
    if (applicationsDatabase[i].candidateId === user.id) applicationsDatabase.splice(i, 1);
  }
  for (let i = notificationsDatabase.length - 1; i >= 0; i--) {
    if (notificationsDatabase[i].userId === user.id) notificationsDatabase.splice(i, 1);
  }
  saveStore();
  return res.json({ success: true, message: 'Your YuvaMitraa account and profile have been permanently deleted.' });
});

// 12. Upload Profile Photo
app.post('/api/user/profile-photo', async (req: Request, res: Response) => {
  const user = await authenticateRequest(req);
  if (!user) return res.status(401).json({ error: 'Authentication token required.' });

  const { photoDataUrl } = req.body;
  if (!photoDataUrl) return res.status(400).json({ error: 'Photo data required.' });

  const nowIso = new Date().toISOString();
  user.photoUrl = photoDataUrl;
  user.profileUpdatedAt = nowIso;
  user.updatedAt = nowIso;
  recordAuditLog('PROFILE_PHOTO_UPDATED', user.email, 'SUCCESS', 'Profile photo updated');
  saveStore();
  return res.json({ success: true, photoUrl: user.photoUrl, profileUpdatedAt: user.profileUpdatedAt, user: sanitizeUser(user) });
});

// 13. Upload & Save Resume File
app.post('/api/user/resume-upload', async (req: Request, res: Response) => {
  const user = await authenticateRequest(req);
  if (!user) return res.status(401).json({ error: 'Authentication token required.' });

  const {
    resumeFileName,
    resumeText,
    resumeUpdatedAt,
  } = req.body;

  const isClearingResume = resumeText === '' && resumeFileName === '';
  const nowIso = new Date().toISOString();

  if (typeof resumeFileName === 'string') user.resumeFileName = resumeFileName.slice(0, 200);
  if (typeof resumeText === 'string') user.resumeText = resumeText.slice(0, 150000);
  if (isClearingResume) {
    user.resumeUpdatedAt = '';
  } else if (typeof resumeUpdatedAt === 'string' && resumeUpdatedAt.trim()) {
    user.resumeUpdatedAt = resumeUpdatedAt.trim().slice(0, 64);
  } else {
    user.resumeUpdatedAt = nowIso;
  }
  user.updatedAt = nowIso;

  const actionEvent = isClearingResume ? 'RESUME_DELETED' : 'RESUME_UPLOADED';
  recordAuditLog(actionEvent, user.email, 'SUCCESS', `Resume updated: ${resumeFileName || 'cleared'}`);
  saveStore();
  return res.json({
    success: true,
    resumeFileName: user.resumeFileName,
    resumeText: user.resumeText,
    resumeUpdatedAt: user.resumeUpdatedAt,
    user: sanitizeUser(user)
  });
});

// 14. Change Password Securely
app.post('/api/user/change-password', async (req: Request, res: Response) => {
  const user = await authenticateRequest(req);
  if (!user) return res.status(401).json({ error: 'Authentication token required.' });

  const { currentPassword, newPassword } = req.body;
  if (!currentPassword || !newPassword) {
    return res.status(400).json({ error: 'Current password and new password are required.' });
  }
  if (newPassword.length < 6) {
    return res.status(400).json({ error: 'New password must be at least 6 characters.' });
  }
  const isValid = verifyPassword(currentPassword, user.passwordHash, user.passwordSalt);
  if (!isValid) {
    return res.status(401).json({ error: 'Incorrect current password.' });
  }
  const { hash, salt } = hashPassword(newPassword);
  user.passwordHash = hash;
  user.passwordSalt = salt;
  recordAuditLog('PASSWORD_CHANGED', user.email, 'SUCCESS', 'User updated password');
  saveStore();
  return res.json({ success: true, message: 'Password updated successfully.' });
});

// Update User Profile Details
const handleUpdateProfile = async (req: Request, res: Response) => {
  const user = await authenticateRequest(req);
  if (!user) return res.status(401).json({ error: 'Authentication token required.' });

  const {
    name,
    phone,
    education,
    college,
    collegeId,
    branch,
    course,
    studyYear,
    rollNumber,
    cgpa,
    graduationYear,
    location,
    preferredLocation,
    workModePreference,
    age,
    skills,
    nonTechnicalSkills,
    interests,
    preferredRoles,
    preferredDomain,
    careerGoals,
    projects,
    githubUrl,
    linkedinUrl,
    portfolioUrl,
    resumeText,
    resumeFileName,
    resumeUpdatedAt,
    companyName,
    designation,
    cinOrRegistrationNumber,
    industry,
    companyWebsite,
    collegeAisheCode,
    collegeWebsite,
    accreditation,
    currentRole,
    yearsOfExperience,
    enrolledCourses,
    savedJobIds,
    badges,
    streakDays,
    xpPoints,
    markProfileUpdated,
    profileUpdatedAt
  } = req.body;

  if (typeof name === 'string' && name.trim()) user.name = name.trim();
  if (phone !== undefined && typeof phone === 'string') user.phone = phone.trim();
  if (typeof education === 'string') user.education = education;
  if (typeof college === 'string') {
    user.college = college;
    user.institution = college;
  }
  if (typeof collegeId === 'string') user.collegeId = collegeId;
  if (typeof branch === 'string') user.branch = branch.trim();
  if (typeof course === 'string') user.course = course.trim();
  if (typeof studyYear === 'string') user.studyYear = studyYear;
  if (typeof rollNumber === 'string') user.rollNumber = rollNumber.trim();
  if (typeof cgpa === 'string') user.cgpa = cgpa.trim();
  if (typeof graduationYear === 'string') user.graduationYear = graduationYear;
  if (typeof location === 'string') user.location = location.trim();
  if (typeof preferredLocation === 'string') user.preferredLocation = preferredLocation.trim();
  if (
    workModePreference === 'Online' ||
    workModePreference === 'Offline' ||
    workModePreference === 'Hybrid' ||
    workModePreference === 'Any'
  ) {
    user.workModePreference = workModePreference;
  }
  if (age !== undefined && age !== null && !Number.isNaN(Number(age))) user.age = Number(age);
  if (Array.isArray(skills)) user.skills = skills;
  if (Array.isArray(nonTechnicalSkills)) user.nonTechnicalSkills = nonTechnicalSkills;
  if (Array.isArray(interests)) user.interests = interests;
  if (Array.isArray(preferredRoles)) user.preferredRoles = preferredRoles;
  if (typeof preferredDomain === 'string') user.preferredDomain = preferredDomain.trim();
  if (typeof careerGoals === 'string') user.careerGoals = careerGoals.trim();
  if (Array.isArray(projects)) user.projects = projects;
  if (githubUrl !== undefined) user.githubUrl = githubUrl;
  if (linkedinUrl !== undefined) user.linkedinUrl = linkedinUrl;
  if (portfolioUrl !== undefined) user.portfolioUrl = portfolioUrl;
  if (typeof resumeText === 'string') user.resumeText = resumeText.slice(0, 150000);
  if (typeof resumeFileName === 'string') user.resumeFileName = resumeFileName.slice(0, 200);
  if (typeof resumeUpdatedAt === 'string') user.resumeUpdatedAt = resumeUpdatedAt.slice(0, 64);
  if (typeof companyName === 'string') user.companyName = companyName.trim();
  if (typeof designation === 'string') user.designation = designation.trim();
  if (typeof cinOrRegistrationNumber === 'string') user.cinOrRegistrationNumber = cinOrRegistrationNumber.trim();
  if (typeof industry === 'string') user.industry = industry.trim();
  if (typeof companyWebsite === 'string') user.companyWebsite = companyWebsite.trim();
  if (typeof collegeAisheCode === 'string') user.collegeAisheCode = collegeAisheCode.trim();
  if (typeof collegeWebsite === 'string') user.collegeWebsite = collegeWebsite.trim();
  if (typeof accreditation === 'string') user.accreditation = accreditation.trim();
  if (typeof currentRole === 'string') user.currentRole = currentRole.trim();
  if (typeof yearsOfExperience === 'string') user.yearsOfExperience = yearsOfExperience.trim();
  if (Array.isArray(enrolledCourses)) user.enrolledCourses = enrolledCourses;
  if (Array.isArray(savedJobIds)) user.savedJobIds = savedJobIds;
  if (Array.isArray(badges)) user.badges = badges;
  if (typeof streakDays === 'number' && streakDays >= 0) user.streakDays = streakDays;
  if (typeof xpPoints === 'number' && xpPoints >= 0) user.xpPoints = xpPoints;

  const nowIso = new Date().toISOString();
  user.updatedAt = nowIso;
  if (markProfileUpdated === true) {
    user.profileUpdatedAt =
      typeof profileUpdatedAt === 'string' && profileUpdatedAt.trim()
        ? profileUpdatedAt.trim().slice(0, 64)
        : nowIso;
  }

  recordAuditLog('PROFILE_UPDATED', user.email, 'SUCCESS', 'Profile details updated', user.role);
  saveStore();
  return res.json({ success: true, profileUpdatedAt: user.profileUpdatedAt, user: sanitizeUser(user) });
};

app.post('/api/user/profile', handleUpdateProfile);
app.put('/api/user/profile', handleUpdateProfile);

// Strictly UID-scoped certificates endpoints
app.get('/api/certificates', async (req: Request, res: Response) => {
  const user = await authenticateRequest(req);
  if (!user) return res.status(401).json({ error: 'Authentication required to view certificates.' });

  const userCerts = certificatesDatabase.filter(c => c.userId === user.id);
  return res.json({ success: true, certificates: userCerts });
});

app.post('/api/certificates/issue', async (req: Request, res: Response) => {
  const user = await authenticateRequest(req);
  if (!user) return res.status(401).json({ error: 'Authentication required to issue certificate.' });
  const { id, courseId, courseTitle, score, instructor, certificateCode, issueDate, qrData } = req.body;
  if (!courseId) return res.status(400).json({ error: 'Course ID is required.' });

  const cleanCode =
    typeof certificateCode === 'string' && certificateCode.trim()
      ? certificateCode.trim().slice(0, 80)
      : `YM-${new Date().getFullYear()}-${crypto.randomInt(100000, 999999)}`;
  const cleanId =
    typeof id === 'string' && id.trim()
      ? id.trim().replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 128)
      : `cert-${Date.now()}-${crypto.randomInt(100, 999)}`;
  const numericScore = Math.max(0, Math.min(100, typeof score === 'number' ? score : 100));
  const nowIso = new Date().toISOString();

  // Deduplicate by (userId, courseId) or certificate id so retries don't duplicate
  let certRecord = certificatesDatabase.find(
    c => c.userId === user.id && (c.id === cleanId || (c.source === 'earned' && c.courseId === String(courseId)))
  );
  if (!certRecord) {
    certificatesIssuedCount += 1;
    certRecord = {
      id: cleanId,
      userId: user.id,
      certificateCode: cleanCode,
      studentName: user.name,
      courseId: String(courseId).slice(0, 128),
      courseTitle: typeof courseTitle === 'string' && courseTitle.trim() ? courseTitle.trim().slice(0, 200) : String(courseId),
      issueDate: typeof issueDate === 'string' && issueDate.trim() ? issueDate.trim().slice(0, 64) : nowIso.split('T')[0],
      scorePercentage: numericScore,
      qrData: typeof qrData === 'string' && qrData.trim() ? qrData.trim().slice(0, 500) : `https://yuvamitraa.gov.in/verify/${cleanCode}`,
      instructor: typeof instructor === 'string' && instructor.trim() ? instructor.trim().slice(0, 160) : 'YuvaMitraa Skill Foundation',
      source: 'earned',
      issuer: 'YuvaMitraa Skill Foundation',
      createdAt: nowIso,
    };
    certificatesDatabase.unshift(certRecord);
  } else {
    certRecord.scorePercentage = Math.max(certRecord.scorePercentage, numericScore);
  }

  if (!Array.isArray(user.enrolledCourses)) user.enrolledCourses = [];
  const existing = user.enrolledCourses.find(c => c.courseId === courseId);
  if (existing) {
    existing.passed = true;
    existing.finalScore = numericScore;
    if (!existing.certificateId) existing.certificateId = certRecord.id;
  } else {
    user.enrolledCourses.push({
      courseId,
      completedModuleIds: [],
      passed: true,
      finalScore: numericScore,
      certificateId: certRecord.id
    });
  }

  recordAuditLog('CERTIFICATE_ISSUED', user.email, 'SUCCESS', `Issued certificate ${certRecord.certificateCode} for ${courseId}`, user.role);
  saveStore();
  return res.json({ success: true, certificateId: certRecord.certificateCode, certificate: certRecord, user: sanitizeUser(user) });
});

app.post('/api/certificates/upload', async (req: Request, res: Response) => {
  const user = await authenticateRequest(req);
  if (!user) return res.status(401).json({ error: 'Authentication required to upload certificate.' });

  const { id, courseTitle, issuer, issueDate, certificateCode, credentialUrl, fileName } = req.body;
  if (!courseTitle || !String(courseTitle).trim()) {
    return res.status(400).json({ error: 'Certificate title is required.' });
  }
  if (!issuer || !String(issuer).trim()) {
    return res.status(400).json({ error: 'Issuing organization is required.' });
  }

  const nowIso = new Date().toISOString();
  const cleanCode =
    typeof certificateCode === 'string' && certificateCode.trim()
      ? certificateCode.trim().slice(0, 80)
      : `EXT-${new Date().getFullYear()}-${crypto.randomInt(100000, 999999)}`;
  const cleanId =
    typeof id === 'string' && id.trim()
      ? id.trim().replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 128)
      : `cert-up-${Date.now()}-${crypto.randomInt(100, 999)}`;

  const safeUrl =
    typeof credentialUrl === 'string' && /^https?:\/\//i.test(credentialUrl.trim())
      ? credentialUrl.trim().slice(0, 500)
      : '';

  const certRecord: CertificateRecord = {
    id: cleanId,
    userId: user.id,
    certificateCode: cleanCode,
    studentName: user.name,
    courseId: 'external-upload',
    courseTitle: String(courseTitle).trim().slice(0, 200),
    issueDate: typeof issueDate === 'string' && issueDate.trim() ? issueDate.trim().slice(0, 64) : nowIso.split('T')[0],
    scorePercentage: 100,
    qrData: safeUrl || `https://yuvamitraa.gov.in/verify/${cleanCode}`,
    instructor: String(issuer).trim().slice(0, 160),
    source: 'uploaded',
    issuer: String(issuer).trim().slice(0, 160),
    credentialUrl: safeUrl || undefined,
    fileName: typeof fileName === 'string' && fileName.trim() ? fileName.trim().slice(0, 200) : undefined,
    createdAt: nowIso,
  };

  certificatesDatabase.unshift(certRecord);
  recordAuditLog('CERTIFICATE_UPLOADED', user.email, 'SUCCESS', `Uploaded certificate "${certRecord.courseTitle}" (${certRecord.certificateCode})`, user.role);
  saveStore();
  return res.json({ success: true, certificate: certRecord });
});

app.delete('/api/certificates/:id', async (req: Request, res: Response) => {
  const user = await authenticateRequest(req);
  if (!user) return res.status(401).json({ error: 'Authentication required to delete certificate.' });

  const { id } = req.params;
  const idx = certificatesDatabase.findIndex(c => c.id === id);
  if (idx === -1) {
    return res.status(404).json({ error: 'Certificate not found.' });
  }
  const target = certificatesDatabase[idx];
  if (target.userId !== user.id && user.role !== 'admin') {
    return res.status(403).json({ error: 'Access denied: You can only delete your own certificates.' });
  }

  certificatesDatabase.splice(idx, 1);
  saveStore();
  return res.json({ success: true });
});

// 15. Report Suspicious Job or Recruiter
interface ReportedJobItem {
  id: string;
  jobId: string;
  jobTitle: string;
  company: string;
  reportedByEmail: string;
  reason: string;
  details?: string;
  reportedAt: string;
  status: 'pending' | 'resolved' | 'dismissed';
}
const reportedJobsStore: ReportedJobItem[] = [
  {
    id: 'rep-seed-1',
    jobId: 'job-flagged-sample',
    jobTitle: 'Data Entry Work From Home (Deposit Required)',
    company: 'Unverified QuickCash Corp',
    reportedByEmail: 'student@example.com',
    reason: 'Asked for upfront registration fee before joining',
    details: 'Recruiter asked for ₹500 fee on WhatsApp before interview.',
    reportedAt: new Date(Date.now() - 86400000).toISOString(),
    status: 'pending'
  }
];

app.post('/api/jobs/report', (req: Request, res: Response) => {
  const { jobId, jobTitle, company, reason, details, userEmail } = req.body;
  if (!jobId || !reason) {
    return res.status(400).json({ error: 'Job ID and reason are required.' });
  }
  const reportItem: ReportedJobItem = {
    id: `rep-${Date.now()}`,
    jobId,
    jobTitle: jobTitle || 'Internship / Job Opening',
    company: company || 'Employer',
    reportedByEmail: userEmail || 'anonymous@user',
    reason,
    details,
    reportedAt: new Date().toISOString(),
    status: 'pending'
  };
  reportedJobsStore.unshift(reportItem);
  recordAuditLog('JOB_REPORTED', userEmail || 'user', 'SUCCESS', `Reported job "${jobTitle}" for "${reason}"`);
  saveStore();
  return res.json({ success: true, message: 'Report submitted. Our moderation team will investigate within 24 hours.' });
});


// ------------------------------------------
// ADMIN MANAGEMENT ENDPOINTS
// ------------------------------------------

// Middleware to verify admin token (supports verified backend admin session or Firebase ID token with admin: true claim)
async function requireAdmin(req: Request, res: Response, next: () => void) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Admin authentication required.' });
  }
  const token = authHeader.split(' ')[1];
  const session = sessions.get(token);
  if (session && Date.now() <= session.expiresAt) {
    const user = usersDatabase.find(u => u.id === session.userId);
    if (user && user.role === 'admin' && user.email.toLowerCase() === AUTHORIZED_ADMIN_EMAIL) {
      return next();
    }
    return res.status(403).json({ error: 'Access forbidden: Administrator privileges required.' });
  }

  try {
    const decoded = await verifyFirebaseIdToken(token);
    if (
      decoded.admin === true &&
      decoded.email_verified === true &&
      String(decoded.email || '').toLowerCase() === AUTHORIZED_ADMIN_EMAIL
    ) {
      return next();
    }
    return res.status(403).json({ error: 'Access forbidden: Verified admin custom claim required.' });
  } catch {
    return res.status(401).json({ error: 'Invalid or expired admin session.' });
  }
}

app.get('/api/admin/stats', requireAdmin, (_req: Request, res: Response) => {
  const students = usersDatabase.filter(u => u.role === 'student').length;
  const colleges = collegesDatabase.length;
  const recruiters = companiesDatabase.length;
  const admins = usersDatabase.filter(u => u.role === 'admin').length;
  const pendingOpps = jobsDatabase.filter(j => j.verificationStatus === 'pending').length;
  const pendingVerifs = verificationRequestsDatabase.filter(v => v.status === 'pending').length;
  const totalPlaced = applicationsDatabase.filter(a => a.status === 'Selected').length;
  const oneDayAgo = Date.now() - 24 * 60 * 60 * 1000;
  const activeTodayUsers = usersDatabase.filter(u => u.lastLoginAt && new Date(u.lastLoginAt).getTime() >= oneDayAgo).length;

  return res.json({
    totalStudents: students,
    totalColleges: colleges,
    totalRecruiters: recruiters,
    totalAdmins: admins,
    totalUsers: usersDatabase.length,
    activeSessions: sessions.size,
    totalJobs: jobsDatabase.length,
    pendingOpportunities: pendingOpps,
    pendingVerifications: pendingVerifs,
    totalApplications: applicationsDatabase.length,
    totalPlaced: totalPlaced,
    totalCertificatesIssued: certificatesIssuedCount,
    activeToday: Math.max(activeTodayUsers, sessions.size)
  });
});

app.get('/api/admin/users', requireAdmin, (_req: Request, res: Response) => {
  return res.json({
    users: usersDatabase.map(sanitizeUser)
  });
});

app.post('/api/admin/user-status', requireAdmin, (req: Request, res: Response) => {
  const { userId, status } = req.body;
  const user = usersDatabase.find(u => u.id === userId);
  if (!user) return res.status(404).json({ error: 'User not found' });
  if (user.role === 'admin') return res.status(400).json({ error: 'Cannot modify Super Administrator status' });

  user.status = status === 'suspended' ? 'suspended' : 'active';
  recordAuditLog('ADMIN_USER_STATUS_CHANGE', user.email, 'SUCCESS', `User status changed to ${user.status}`);
  saveStore();
  return res.json({ success: true, user: sanitizeUser(user) });
});

app.get('/api/admin/audit-logs', requireAdmin, (_req: Request, res: Response) => {
  return res.json({
    auditLogs
  });
});

app.get('/api/admin/reported-jobs', requireAdmin, (_req: Request, res: Response) => {
  return res.json({
    success: true,
    reportedJobs: reportedJobsStore
  });
});

app.post('/api/admin/reported-jobs/:id/action', requireAdmin, (req: Request, res: Response) => {
  const { id } = req.params;
  const { action } = req.body;
  const report = reportedJobsStore.find(r => r.id === id);
  if (!report) return res.status(404).json({ error: 'Report not found' });
  report.status = action === 'dismiss' ? 'dismissed' : 'resolved';

  if (action === 'resolve') {
    const job = jobsDatabase.find(j => j.id === report.jobId);
    if (job) {
      job.verificationStatus = 'rejected';
      job.isVerified = false;
      job.verificationEvidence = 'Flagged by Moderation Team following user fraud reports.';
    }
  }

  saveStore();
  return res.json({ success: true, report });
});

// ------------------------------------------
// 1. OPPORTUNITIES & INTERNSHIPS API
// ------------------------------------------

function resolveOpportunitySourceLabel(sourceName: string): string {
  const lower = String(sourceName || '').toLowerCase();
  if (lower.includes('aicte')) return 'AICTE Portal';
  if (lower.includes('ncs') || lower.includes('national career')) return 'National Career Service (NCS)';
  if (lower.includes('indianapi')) return 'IndianAPI Jobs';
  if (lower.includes('arbeitnow')) return 'Arbeitnow';
  if (lower.includes('remotive')) return 'Remotive';
  if (lower.includes('firestore')) return 'Firestore Verified';
  return sourceName || 'Verified Partner';
}

function mapInternshipToJobRecord(internship: InternshipListing): JobRecord {
  const sourceLabel = resolveOpportunitySourceLabel(internship.sourceName);
  const posted = internship.createdAt ? String(internship.createdAt).split('T')[0] : 'Active Opening';
  return {
    id: internship.id,
    title: internship.title,
    company: internship.companyName,
    companyLogo:
      internship.companyLogo ||
      (internship.isGovernmentScheme
        ? 'https://images.unsplash.com/photo-1541872703-74c5e44368f9?auto=format&fit=crop&w=120&q=80'
        : `https://ui-avatars.com/api/?name=${encodeURIComponent(internship.companyName)}&background=0284C7&color=fff`),
    creatorRole: 'admin',
    location: internship.location,
    city: internship.location.split(',')[0].trim() || 'India',
    coordinates: resolveIndianCityCoordinates(internship.location),
    type: internship.workMode === 'Remote' ? 'remote' : 'internship',
    category: internship.category || (internship.isGovernmentScheme ? 'Government' : 'Tech'),
    stipend: internship.stipend || '',
    stipendAmount: parseCompensationAmount(internship.stipend),
    duration: internship.duration || 'Internship',
    requiredSkills: internship.skills || [],
    eligibility: internship.eligibility,
    description: internship.description,
    responsibilities: [],
    perks: [],
    deadline: internship.applicationDeadline || 'Open',
    applicantsCount: 0,
    postedDate: posted,
    isVerified: internship.verifiedStatus === 'Verified',
    verificationStatus: internship.verifiedStatus === 'Verified' ? 'approved' : 'pending',
    verificationEvidence: `Source: ${sourceLabel}`,
    opportunitySource: sourceLabel,
    originalUrl: internship.applyUrl,
    externalSourceUrl: internship.applyUrl,
    dateVerified: internship.lastVerifiedAt ? String(internship.lastVerifiedAt).split('T')[0] : undefined,
    isGovernmentSponsored: Boolean(internship.isGovernmentScheme),
  };
}

function mapExternalJobToJobRecord(job: JobListing): JobRecord {
  const sourceLabel = resolveOpportunitySourceLabel(job.sourceName);
  const posted = job.createdAt ? String(job.createdAt).split('T')[0] : 'Active Opening';
  return {
    id: job.id,
    title: job.title,
    company: job.companyName,
    companyLogo:
      job.companyLogo ||
      `https://ui-avatars.com/api/?name=${encodeURIComponent(job.companyName)}&background=0F172A&color=fff`,
    creatorRole: 'admin',
    location: job.location,
    city: job.location.split(',')[0].trim() || 'Remote',
    coordinates: resolveIndianCityCoordinates(job.location),
    type: job.workMode === 'Remote' ? 'remote' : (job.employmentType === 'Internship' ? 'internship' : (job.employmentType === 'Part-time' ? 'part-time' : 'full-time')),
    category: job.category || 'Tech',
    stipend: job.salary || '',
    stipendAmount: parseCompensationAmount(job.salary),
    duration: job.employmentType || 'Full-time',
    requiredSkills: job.requiredSkills || [],
    description: job.description,
    responsibilities: [],
    perks: [],
    deadline: 'Open',
    applicantsCount: 0,
    postedDate: posted,
    isVerified: job.verifiedStatus === 'Verified',
    verificationStatus: job.verifiedStatus === 'Verified' ? 'approved' : 'pending',
    verificationEvidence: `Source: ${sourceLabel}`,
    opportunitySource: sourceLabel,
    originalUrl: job.applyUrl,
    externalSourceUrl: job.applyUrl,
    dateVerified: job.lastVerifiedAt ? String(job.lastVerifiedAt).split('T')[0] : undefined,
    isGovernmentSponsored: job.sourceName.includes('NCS') || job.sourceName.includes('National Career Service'),
  };
}

// Fetch Opportunities (Returns approved opportunities, plus live synced external listings)
app.get('/api/opportunities', async (req: Request, res: Response) => {
  try {
    // Cap initial external sync wait at 1.5s so opportunities never stall user startup on slow networks
    await syncEngine.ensureInitialSync(1500).catch(() => {});
    const {
      category,
      type,
      search,
      collegeId,
      creatorId,
      showAll,
      source,
      skills,
      education,
      interests,
      preferredLocation,
      page,
      limit,
    } = req.query;

    // Base database listings (automatically exclude expired deadlines)
    const todayIso = new Date().toISOString().split('T')[0];
    const isExpiredDeadline = (deadline?: string): boolean => {
      const d = String(deadline || '').trim();
      if (!d || /rolling|open|ongoing|active/i.test(d)) return false;
      if (/^\d{4}-\d{2}-\d{2}$/.test(d)) return d < todayIso;
      const parsed = Date.parse(d);
      return !Number.isNaN(parsed) && parsed < Date.now() - 24 * 60 * 60 * 1000;
    };

    let list = jobsDatabase.filter(j => !isExpiredDeadline(j.deadline));

    // Filter by approval status
    if (showAll !== 'true') {
      list = list.filter(j => j.verificationStatus === 'approved' || (creatorId && j.creatorId === creatorId));
    }

    // Merge active verified listings from SyncEngine (Arbeitnow, Remotive, & any configured adapters)
    const externalInternships = syncEngine.getInternships({ includeExpired: false }).map(mapInternshipToJobRecord);
    const externalJobs = syncEngine.getJobs({ includeExpired: false }).map(mapExternalJobToJobRecord);
    const combined = [...list, ...externalInternships, ...externalJobs].filter(item => !isExpiredDeadline(item.deadline));

    // Deduplicate by ID
    const seenIds = new Set<string>();
    let uniqueList: JobRecord[] = [];
    for (const item of combined) {
      if (!seenIds.has(item.id)) {
        seenIds.add(item.id);
        uniqueList.push(item);
      }
    }

    if (source && source !== 'All') {
      const s = String(source).toLowerCase();
      uniqueList = uniqueList.filter(j => (j.opportunitySource || '').toLowerCase().includes(s));
    }

    if (category && category !== 'All') {
      uniqueList = uniqueList.filter(j => j.category.toLowerCase() === String(category).toLowerCase());
    }

    if (type && type !== 'All') {
      uniqueList = uniqueList.filter(j => j.type === type);
    }

    if (collegeId) {
      uniqueList = uniqueList.filter(j => !j.collegeId || j.collegeId === collegeId);
    }

    if (search) {
      const q = String(search).toLowerCase();
      uniqueList = uniqueList.filter(j =>
        j.title.toLowerCase().includes(q) ||
        j.company.toLowerCase().includes(q) ||
        j.location.toLowerCase().includes(q) ||
        j.description.toLowerCase().includes(q) ||
        j.requiredSkills.some(s => s.toLowerCase().includes(q))
      );
    }

    // Optional server-side filtering by student skills, education, interests & location
    if (skills || education || interests || preferredLocation) {
      const profileCriteria = {
        skills: skills ? String(skills).split(',').map(s => s.trim()).filter(Boolean) : [],
        education: education ? String(education) : '',
        interests: interests ? String(interests).split(',').map(s => s.trim()).filter(Boolean) : [],
        preferredLocation: preferredLocation ? String(preferredLocation) : '',
        location: preferredLocation ? String(preferredLocation) : '',
      };
      uniqueList = uniqueList
        .map(job => ({ job, match: matchJobWithStudentProfile(job as unknown as Job, profileCriteria) }))
        .filter(entry => entry.match.matches)
        .sort((a, b) => b.match.relevanceScore - a.match.relevanceScore)
        .map(entry => entry.job);
    }

    const total = uniqueList.length;
    const parsedLimit = limit ? Math.max(1, Math.min(200, Number(limit) || 0)) : 0;
    const parsedPage = page ? Math.max(1, Number(page) || 1) : 1;

    const lastSyncedAt = syncEngine.getLastSyncAt();

    if (parsedLimit > 0) {
      const start = (parsedPage - 1) * parsedLimit;
      const pagedJobs = uniqueList.slice(start, start + parsedLimit);
      return res.json({
        success: true,
        jobs: pagedJobs,
        total,
        page: parsedPage,
        limit: parsedLimit,
        hasMore: start + parsedLimit < total,
        lastSyncedAt,
      });
    }

    return res.json({ success: true, jobs: uniqueList, total, lastSyncedAt });
  } catch (error: any) {
    return res.status(500).json({ error: 'Failed to fetch opportunities' });
  }
});

// ------------------------------------------
// AUTOMATIC DATA INTEGRATION ENDPOINTS
// ------------------------------------------

// 1. Get Genuine Internships (Arbeitnow, Remotive, AICTE & Verified Partners)
app.get('/api/external/internships', async (req: Request, res: Response) => {
  try {
    await syncEngine.ensureInitialSync().catch(() => {});
    const { keyword, search, source, location, workMode, includeExpired } = req.query;
    const items = syncEngine.getInternships({
      keyword: (keyword || search) ? String(keyword || search) : undefined,
      source: source ? String(source) : undefined,
      location: location ? String(location) : undefined,
      workMode: workMode ? String(workMode) : undefined,
      includeExpired: includeExpired === 'true'
    });
    return res.json({ success: true, count: items.length, internships: items });
  } catch (err: any) {
    return res.status(500).json({ error: 'Failed to retrieve genuine internships' });
  }
});

// 2. Get Genuine Jobs (Arbeitnow, Remotive, IndianAPI & NCS)
app.get('/api/external/jobs', async (req: Request, res: Response) => {
  try {
    await syncEngine.ensureInitialSync().catch(() => {});
    const { keyword, search, source, location, workMode, employmentType, type, includeExpired } = req.query;
    const items = syncEngine.getJobs({
      keyword: (keyword || search) ? String(keyword || search) : undefined,
      source: source ? String(source) : undefined,
      location: location ? String(location) : undefined,
      workMode: workMode ? String(workMode) : undefined,
      employmentType: (employmentType || type) ? String(employmentType || type) : undefined,
      includeExpired: includeExpired === 'true'
    });
    return res.json({ success: true, count: items.length, jobs: items });
  } catch (err: any) {
    return res.status(500).json({ error: 'Failed to retrieve genuine jobs' });
  }
});

// 3. Get Sources Status (Admin Data Integration Dashboard)
app.get('/api/external/sources', (_req: Request, res: Response) => {
  try {
    const sources = syncEngine.getSourcesStatus();
    return res.json({ success: true, sources });
  } catch (err: any) {
    return res.status(500).json({ error: 'Failed to retrieve sources status' });
  }
});

// 4. Get Data Synchronization Logs (Audit Trail)
app.get('/api/external/sync-logs', (req: Request, res: Response) => {
  try {
    const limit = Number(req.query.limit) || 50;
    const logs = syncEngine.getSyncLogs(limit);
    return res.json({ success: true, count: logs.length, logs });
  } catch (err: any) {
    return res.status(500).json({ error: 'Failed to retrieve sync logs' });
  }
});

// 5. Trigger Manual Sync (Admin only)
app.post('/api/external/sync/trigger', requireAdmin, async (req: Request, res: Response) => {
  try {
    const { sourceId } = req.body;
    const results = await syncEngine.triggerManualSync(sourceId);
    return res.json({ success: true, message: 'Synchronization completed successfully', results });
  } catch (err: any) {
    return res.status(500).json({ error: err.message || 'Manual synchronization failed' });
  }
});

// 6. Pause / Enable Source Adapter (Admin only)
app.post('/api/external/sources/:id/toggle', requireAdmin, (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const { enabled } = req.body;
    const ok = syncEngine.toggleSource(id, Boolean(enabled));
    if (!ok) return res.status(404).json({ error: 'Source adapter not found' });
    return res.json({ success: true, message: `Source "${id}" ${enabled ? 'enabled' : 'paused'}` });
  } catch (err: any) {
    return res.status(500).json({ error: 'Failed to toggle source adapter' });
  }
});

// 7. Personalized Recommendations for Student (40/25/20/10/5 Weighted AI Matching + Skill Gap Analysis)
app.post('/api/external/recommendations', async (req: Request, res: Response) => {
  try {
    await syncEngine.ensureInitialSync().catch(() => {});
    const { studentProfile, firestoreInternships = [], limit = 8 } = req.body;
    const maxItems = Math.min(Math.max(Number(limit) || 8, 1), 20);

    const allInternships = syncEngine.getInternships();
    const allExternalJobs = syncEngine.getJobs();
    const strictlyInternJobs = allExternalJobs.filter(
      j => j.employmentType === 'Internship' || /intern|trainee|fellow|apprentice|junior|entry|graduate/i.test(j.title)
    );
    const seenExternalJobIds = new Set(strictlyInternJobs.map(j => j.id));
    const externalInternshipJobs =
      allInternships.length + strictlyInternJobs.length >= maxItems
        ? strictlyInternJobs
        : [
            ...strictlyInternJobs,
            ...allExternalJobs.filter(j => !seenExternalJobIds.has(j.id)).slice(0, 30),
          ];

    const mapExternalMode = (wm?: string): 'Online' | 'Offline' | 'Hybrid' => {
      if (wm === 'Remote') return 'Online';
      if (wm === 'Hybrid') return 'Hybrid';
      return 'Offline';
    };

    const externalCandidates: UnifiedInternshipCandidate[] = [
      ...allInternships.map(i => ({
        id: i.id,
        jobId: i.id,
        title: i.title,
        companyName: i.companyName,
        description: i.description || '',
        category: i.category || (i.isGovernmentScheme ? 'Government' : 'Tech'),
        type: 'internship',
        requiredSkills: i.skills || [],
        eligibility: i.eligibility || 'Open to eligible students',
        stipend: i.stipend || '',
        duration: i.duration || 'Internship',
        workMode: mapExternalMode(i.workMode),
        location: i.location || 'Remote',
        applicationDeadline: i.applicationDeadline || 'Open',
        applyUrl: i.applyUrl || i.sourceUrl || '',
        sourceName: i.sourceName,
        isVerified: i.verifiedStatus === 'Verified',
        isGovernmentSponsored: Boolean(i.isGovernmentScheme),
        verifiedStatus: i.verifiedStatus,
      })),
      ...externalInternshipJobs.map(j => ({
        id: j.id,
        jobId: j.id,
        title: j.title,
        companyName: j.companyName,
        description: j.description || '',
        category: j.category || 'Tech',
        type: 'internship',
        requiredSkills: j.requiredSkills || [],
        eligibility: 'Open to eligible students & early-career applicants',
        stipend: j.salary || '',
        duration: j.employmentType || 'Role',
        workMode: mapExternalMode(j.workMode),
        location: j.location || 'Remote',
        applicationDeadline: 'Open',
        applyUrl: j.applyUrl || j.sourceUrl || '',
        sourceName: j.sourceName,
        isVerified: j.verifiedStatus === 'Verified',
        isGovernmentSponsored: j.sourceName.includes('NCS') || j.sourceName.includes('National Career Service'),
        verifiedStatus: j.verifiedStatus,
      })),
    ];

    const firestoreCandidates: UnifiedInternshipCandidate[] = Array.isArray(firestoreInternships)
      ? firestoreInternships
          .filter((item: any) => item && item.verifiedStatus === 'Verified' && item.title && item.companyName)
          .map((item: any) => ({
            id: String(item.id),
            jobId: String(item.id),
            title: String(item.title),
            companyName: String(item.companyName),
            description: String(item.description || ''),
            category: item.isGovernmentScheme ? 'Government' : 'Tech',
            type: 'internship',
            requiredSkills: Array.isArray(item.skills) ? item.skills.map(String) : [],
            eligibility: String(item.eligibility || 'Open to eligible students'),
            stipend: String(item.stipend || ''),
            duration: String(item.duration || 'Internship'),
            workMode: mapExternalMode(item.workMode),
            location: String(item.location || 'India'),
            applicationDeadline: String(item.applicationDeadline || 'Active Opening'),
            applyUrl: String(item.applyUrl || item.sourceUrl || ''),
            sourceName: String(item.sourceName || 'Verified Partner'),
            isVerified: true,
            isGovernmentSponsored: Boolean(item.isGovernmentScheme),
            verifiedStatus: 'Verified',
          }))
      : [];

    const platformCandidates: UnifiedInternshipCandidate[] = jobsDatabase
      .filter(j => j.verificationStatus === 'approved' && (j.type === 'internship' || j.type === 'remote' || /intern|trainee|fellow/i.test(j.title)))
      .map(j => jobToCandidate(j as unknown as Job));

    const allCandidates = [...externalCandidates, ...firestoreCandidates, ...platformCandidates];

    const sourceStatus = {
      externalApiCount: externalCandidates.length,
      firestoreCount: firestoreCandidates.length,
      platformVerifiedCount: platformCandidates.length,
      externalUnavailable: externalCandidates.length === 0,
      totalVerifiedCount: allCandidates.length,
    };

    if (!studentProfile || allCandidates.length === 0) {
      return res.json({
        success: true,
        recommendations: [],
        overallMissingSkills: [],
        topSkillGapResources: [],
        beginnerFriendlyCount: 0,
        profileSignature: '',
        sourceStatus,
      });
    }

    const ranked = rankInternshipsForStudent(studentProfile, allCandidates, maxItems);

    // Optional Gemini enrichment strictly for personalized "Why this internship matches you" narrative (non-blocking)
    if (process.env.GEMINI_API_KEY && ranked.recommendations.length > 0) {
      try {
        const promptItems = ranked.recommendations.slice(0, 6).map(r => ({
          id: r.internshipId,
          title: r.title,
          companyName: r.companyName,
          matchScore: r.matchScore,
          matchedSkills: r.matchedSkills,
          missingSkills: r.missingSkills,
          breakdown: r.breakdown,
          location: r.location,
          workMode: r.workMode,
          eligibility: r.eligibility,
        }));

        const aiPrompt = `You are the YuvaMitraa AI Career Advisor.
Write concise, personalized 1-2 sentence explanations ("why it matches") for why each verified internship fits this specific student.

Student Profile:
- Name: ${studentProfile.name || 'Student'}
- Education: ${studentProfile.education || ''} | Course: ${studentProfile.course || ''} | Branch: ${studentProfile.branch || ''} | Semester/Year: ${studentProfile.studyYear || ''}
- Technical Skills: ${(studentProfile.skills || []).join(', ') || 'None specified yet'}
- Non-Technical Skills: ${(studentProfile.nonTechnicalSkills || []).join(', ') || 'None specified'}
- Areas of Interest: ${(studentProfile.interests || []).join(', ') || 'General'}
- Preferred Domain: ${studentProfile.preferredDomain || 'Open'}
- Career Goals: ${studentProfile.careerGoals || 'Industry internship readiness'}
- Preferred Location: ${studentProfile.preferredLocation || studentProfile.location || 'India'}
- Work Mode Preference: ${studentProfile.workModePreference || 'Any'}

Verified Ranked Matches (DO NOT alter matchScore or invent companies/skills):
${JSON.stringify(promptItems)}

For each internship ID, write an encouraging, concrete "matchReason" referencing the student's actual matched skills, branch/interest, location preference, and mention missing skills (if any) they can bridge.`;

        const aiResponse = await generateContentWithRetry(
          {
            model: 'gemini-4-hydrogen',
            contents: aiPrompt,
            config: {
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    id: { type: Type.STRING },
                    matchReason: { type: Type.STRING },
                  },
                },
              },
              thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            },
          },
          15000,
          'RecommendationNarrative'
        );

        const parsedReasons = cleanAndParseJSON(aiResponse.text || '[]');
        if (Array.isArray(parsedReasons)) {
          for (const rec of ranked.recommendations) {
            const enriched = parsedReasons.find((p: any) => p?.id === rec.internshipId && typeof p?.matchReason === 'string' && p.matchReason.trim());
            if (enriched) {
              rec.matchReason = enriched.matchReason.trim();
            }
          }
        }
      } catch (aiErr: any) {
        console.warn('[Recommendations] Gemini explanation enrichment skipped (using deterministic grounded reasons):', aiErr?.message || aiErr);
      }
    }

    return res.json({
      success: true,
      recommendations: ranked.recommendations,
      overallMissingSkills: ranked.overallMissingSkills,
      topSkillGapResources: ranked.topSkillGapResources,
      beginnerFriendlyCount: ranked.beginnerFriendlyCount,
      profileSignature: ranked.profileSignature,
      sourceStatus,
      updatedAt: new Date().toISOString(),
    });
  } catch (err: any) {
    return sendAiError(res, err, 'Failed to generate AI recommendations.');
  }
});

// Post Genuine Opportunity (With Fraud Detection & Verification Queue)
app.post('/api/opportunities', async (req: Request, res: Response) => {
  try {
    const creator = await authenticateRequest(req);
    if (!creator) {
      return res.status(401).json({ error: 'Authentication required to post an opportunity.' });
    }
    if (creator.role !== 'recruiter' && creator.role !== 'college' && creator.role !== 'admin') {
      return res.status(403).json({ error: 'Only verified recruiters, colleges, or administrators can post opportunities.' });
    }

    const {
      title,
      company,
      companyLogo,
      location,
      city,
      type = 'internship',
      category = 'Tech',
      stipend,
      stipendAmount = 15000,
      duration = '3 Months',
      requiredSkills = [],
      eligibility,
      description,
      responsibilities = [],
      perks = [],
      deadline = '2026-12-31',
      opportunitySource = 'Direct Employer',
      collegeId,
      targetColleges
    } = req.body;

    if (!title || !company || !description) {
      return res.status(400).json({ error: 'Opportunity title, organization name, and description are required.' });
    }

    const fraudTriggers = ['registration fee', 'deposit money', 'pay money', 'security deposit', 'telegram only', 'earn 50000 daily without work'];
    const lowerDesc = `${title} ${description} ${(Array.isArray(responsibilities) ? responsibilities : []).join(' ')}`.toLowerCase();
    const hasFraudTrigger = fraudTriggers.some(trigger => lowerDesc.includes(trigger));

    if (hasFraudTrigger) {
      recordAuditLog('OPPORTUNITY_FLAGGED', creator.email || company, 'BLOCKED', `Suspicious keywords detected in opportunity "${title}"`);
      return res.status(400).json({
        error: 'Opportunity rejected by automated anti-fraud policy: Asking for registration fees or security deposits is strictly prohibited on YuvaMitraa.'
      });
    }

    const isVerifiedCreator = creator.isVerified === true || creator.role === 'admin' || creator.role === 'college';
    const verificationStatus = isVerifiedCreator ? 'approved' : 'pending';
    const isVerified = isVerifiedCreator;
    const jobLocation = location?.trim() || 'India';

    const newJob: JobRecord = {
      id: `job-${Date.now()}`,
      title: title.trim(),
      company: company.trim(),
      companyLogo: companyLogo || 'https://images.unsplash.com/photo-1542744173-8e7e53415bb0?auto=format&fit=crop&w=120&q=80',
      creatorId: creator.id,
      creatorRole: creator.role === 'college' ? 'college' : (creator.role === 'admin' ? 'admin' : 'recruiter'),
      collegeId: collegeId || (creator.role === 'college' ? creator.collegeId : undefined),
      targetColleges,
      location: jobLocation,
      city: city?.trim() || jobLocation.split(',')[0].trim() || 'India',
      coordinates: resolveIndianCityCoordinates(jobLocation),
      type,
      category,
      stipend: stipend || '₹18,000 / month',
      stipendAmount: Number(stipendAmount) || 18000,
      duration,
      requiredSkills: Array.isArray(requiredSkills) ? requiredSkills : String(requiredSkills).split(',').map(s => s.trim()).filter(Boolean),
      eligibility: eligibility || 'Open to all eligible undergraduate and graduate students with relevant skills.',
      description: description.trim(),
      responsibilities: Array.isArray(responsibilities) && responsibilities.length > 0 ? responsibilities : ['Contribute to team deliverables', 'Document work progress', 'Participate in learning syncs'],
      perks: Array.isArray(perks) && perks.length > 0 ? perks : ['Certificate of Completion', 'PPO Consideration', 'Flexible Timings'],
      deadline,
      applicantsCount: 0,
      postedDate: 'Just now',
      isVerified,
      verificationStatus,
      verificationEvidence: isVerifiedCreator ? `Verified by ${creator.role === 'college' ? 'College Placement Office' : 'Corporate Identity MCA Gateway'}` : undefined,
      opportunitySource: creator.role === 'college' ? 'College Placement Cell' : opportunitySource
    };

    jobsDatabase.unshift(newJob);

    if (!isVerifiedCreator) {
      verificationRequestsDatabase.unshift({
        id: `vreq-${Date.now()}`,
        entityId: newJob.id,
        entityType: 'opportunity',
        name: `${newJob.title} (${newJob.company})`,
        identifier: `Job ID: ${newJob.id}`,
        submittedAt: new Date().toISOString(),
        status: 'pending',
        details: `New opportunity posted by unverified employer ${company}. Stipend: ${newJob.stipend}. Requires admin moderation before public listing.`
      });

      notificationsDatabase.unshift({
        id: `notif-${Date.now()}`,
        targetRole: 'admin',
        title: 'New Opportunity Awaiting Approval',
        message: `"${newJob.title}" at ${newJob.company} has been submitted for verification.`,
        date: 'Just now',
        type: 'verification',
        read: false,
        actionTab: 'admin'
      });
    }

    recordAuditLog('OPPORTUNITY_POSTED', creator.email, 'SUCCESS', `Posted opportunity "${title}" (Status: ${verificationStatus})`);
    saveStore();

    return res.json({
      success: true,
      job: newJob,
      message: isVerifiedCreator
        ? 'Opportunity published successfully and visible to candidates!'
        : 'Opportunity submitted! It is currently in the verification queue and will appear publicly once approved by administrators.'
    });
  } catch (error: any) {
    return res.status(500).json({ error: 'Failed to post opportunity' });
  }
});

// Update Opportunity (Owner or Admin)
app.put('/api/opportunities/:id', async (req: Request, res: Response) => {
  try {
    const user = await authenticateRequest(req);
    if (!user) return res.status(401).json({ error: 'Authentication required.' });

    const { id } = req.params;
    const job = jobsDatabase.find(j => j.id === id);
    if (!job) return res.status(404).json({ error: 'Opportunity not found' });

    if (user.role !== 'admin' && job.creatorId !== user.id) {
      return res.status(403).json({ error: 'Access denied: You can only edit opportunities you created.' });
    }

    const { title, company, location, city, type, category, stipend, stipendAmount, duration, requiredSkills, eligibility, description, deadline } = req.body;
    const fraudTriggers = ['registration fee', 'deposit money', 'pay money', 'security deposit', 'telegram only', 'earn 50000 daily without work'];
    const combinedText = `${title || job.title} ${description || job.description}`.toLowerCase();
    if (fraudTriggers.some(t => combinedText.includes(t))) {
      return res.status(400).json({ error: 'Update rejected by automated anti-fraud policy.' });
    }

    if (typeof title === 'string' && title.trim()) job.title = title.trim();
    if (typeof company === 'string' && company.trim()) job.company = company.trim();
    if (typeof location === 'string' && location.trim()) {
      job.location = location.trim();
      job.coordinates = resolveIndianCityCoordinates(job.location);
    }
    if (typeof city === 'string' && city.trim()) job.city = city.trim();
    if (type) job.type = type;
    if (category) job.category = category;
    if (typeof stipend === 'string') job.stipend = stipend;
    if (stipendAmount !== undefined) job.stipendAmount = Number(stipendAmount) || job.stipendAmount;
    if (typeof duration === 'string') job.duration = duration;
    if (Array.isArray(requiredSkills)) job.requiredSkills = requiredSkills;
    if (typeof eligibility === 'string') job.eligibility = eligibility;
    if (typeof description === 'string' && description.trim()) job.description = description.trim();
    if (typeof deadline === 'string') job.deadline = deadline;

    recordAuditLog('OPPORTUNITY_UPDATED', user.email, 'SUCCESS', `Updated opportunity "${job.title}"`);
    saveStore();
    return res.json({ success: true, job });
  } catch {
    return res.status(500).json({ error: 'Failed to update opportunity' });
  }
});

// Admin Approve / Reject Opportunity
app.post('/api/opportunities/:id/verify', requireAdmin, (req: Request, res: Response) => {
  const { id } = req.params;
  const { action, evidenceNotes } = req.body;
  const job = jobsDatabase.find(j => j.id === id);
  if (!job) return res.status(404).json({ error: 'Opportunity not found' });

  if (action === 'approve') {
    job.isVerified = true;
    job.verificationStatus = 'approved';
    job.verificationEvidence = evidenceNotes || 'Admin Verified: Company credentials and opportunity validity confirmed.';
  } else {
    job.isVerified = false;
    job.verificationStatus = 'rejected';
    job.verificationEvidence = evidenceNotes || 'Rejected by platform moderation guidelines.';
  }

  const vreq = verificationRequestsDatabase.find(v => v.entityId === id);
  if (vreq) {
    vreq.status = action === 'approve' ? 'approved' : 'rejected';
    vreq.actionNotes = evidenceNotes;
  }

  recordAuditLog('OPPORTUNITY_VERIFICATION', 'admin', 'SUCCESS', `Opportunity ${id} marked ${job.verificationStatus}`);
  saveStore();
  return res.json({ success: true, job });
});

// Delete Opportunity
app.delete('/api/opportunities/:id', async (req: Request, res: Response) => {
  const user = await authenticateRequest(req);
  if (!user) return res.status(401).json({ error: 'Authentication required.' });

  const { id } = req.params;
  const index = jobsDatabase.findIndex(j => j.id === id);
  if (index === -1) return res.status(404).json({ error: 'Opportunity not found' });

  if (user.role !== 'admin' && jobsDatabase[index].creatorId !== user.id) {
    return res.status(403).json({ error: 'Access denied: You can only delete opportunities you created.' });
  }

  const deleted = jobsDatabase.splice(index, 1)[0];
  recordAuditLog('OPPORTUNITY_DELETED', user.email, 'SUCCESS', `Opportunity "${deleted.title}" removed`);
  saveStore();
  return res.json({ success: true, message: 'Opportunity removed successfully.' });
});

// ------------------------------------------
// 2. APPLICATIONS MANAGEMENT & TRACKING API
// ------------------------------------------

// Fetch Applications (Authenticated & Role-Scoped)
app.get('/api/applications', async (req: Request, res: Response) => {
  try {
    const user = await authenticateRequest(req);
    if (!user) {
      return res.status(401).json({ error: 'Authentication required to view applications.' });
    }

    const { candidateEmail, jobId, collegeName, status } = req.query;
    let list = [...applicationsDatabase];

    if (user.role === 'student' || user.role === 'experienced') {
      list = list.filter(
        a =>
          a.candidateId === user.id ||
          (!a.candidateId && a.candidateEmail.toLowerCase() === user.email.toLowerCase())
      );
    } else if (user.role === 'recruiter') {
      const ownedJobIds = new Set(jobsDatabase.filter(j => j.creatorId === user.id).map(j => j.id));
      const companyLower = (user.companyName || '').toLowerCase();
      list = list.filter(a => ownedJobIds.has(a.jobId) || (companyLower && a.company.toLowerCase() === companyLower));
    } else if (user.role === 'college') {
      const userCollegeLower = (user.college || '').toLowerCase();
      if (userCollegeLower) {
        list = list.filter(a => a.candidateCollege?.toLowerCase().includes(userCollegeLower));
      } else {
        list = [];
      }
    }

    if (candidateEmail && user.role === 'admin') {
      list = list.filter(a => a.candidateEmail.toLowerCase() === String(candidateEmail).toLowerCase());
    }
    if (jobId) {
      list = list.filter(a => a.jobId === jobId);
    }
    if (collegeName && user.role === 'admin') {
      list = list.filter(a => a.candidateCollege?.toLowerCase() === String(collegeName).toLowerCase());
    }
    if (status && status !== 'All') {
      list = list.filter(a => a.status === status);
    }

    return res.json({ success: true, applications: list });
  } catch (error: any) {
    return res.status(500).json({ error: 'Failed to fetch applications' });
  }
});

// Candidate Applies for Opportunity (Supports both local and synced AICTE/NCS/IndianAPI jobs)
app.post('/api/applications/apply', async (req: Request, res: Response) => {
  try {
    const candidate = await authenticateRequest(req);
    if (!candidate) {
      return res.status(401).json({ error: 'Please sign in to submit an application.' });
    }

    const { jobId, coverLetter, matchScore } = req.body;
    if (!jobId) {
      return res.status(400).json({ error: 'Job ID is required.' });
    }

    const externalInternships = syncEngine.getInternships().map(mapInternshipToJobRecord);
    const externalJobs = syncEngine.getJobs().map(mapExternalJobToJobRecord);
    const job =
      jobsDatabase.find(j => j.id === jobId) ||
      externalInternships.find(j => j.id === jobId) ||
      externalJobs.find(j => j.id === jobId);

    if (!job) {
      return res.status(404).json({ error: 'Opportunity not found or no longer available.' });
    }

    const existingApp = applicationsDatabase.find(a =>
      a.jobId === jobId && (a.candidateId === candidate.id || a.candidateEmail.toLowerCase() === candidate.email.toLowerCase())
    );
    if (existingApp) {
      return res.status(400).json({
        error: `You have already applied for "${job.title}" at ${job.company}. Current status: ${existingApp.status}.`
      });
    }

    const newApp: ApplicationRecord = {
      id: `app-${Date.now()}`,
      jobId,
      jobTitle: job.title,
      company: job.company,
      candidateId: candidate.id,
      candidateName: candidate.name,
      candidateEmail: candidate.email,
      candidatePhone: candidate.phone || '',
      candidateCollege: candidate.college || candidate.institution || '',
      candidateBranch: candidate.branch || '',
      candidateGraduationYear: candidate.graduationYear || '',
      candidateSkills: candidate.skills || [],
      candidateResumeText: candidate.resumeText || '',
      status: 'Applied',
      appliedDate: new Date().toISOString().split('T')[0],
      updatedDate: new Date().toISOString().split('T')[0],
      coverLetter: coverLetter || '',
      matchScore: typeof matchScore === 'number' ? matchScore : undefined,
      notes: 'Application received and queued for recruiter review.'
    };

    applicationsDatabase.unshift(newApp);
    const localJob = jobsDatabase.find(j => j.id === jobId);
    if (localJob) {
      localJob.applicantsCount = (localJob.applicantsCount || 0) + 1;
    }

    notificationsDatabase.unshift({
      id: `notif-${Date.now()}`,
      userId: candidate.id,
      targetRole: candidate.role === 'admin' ? 'admin' : 'student',
      title: `Applied to ${job.company}`,
      message: `Your application for "${job.title}" was submitted successfully.`,
      date: 'Just now',
      type: 'application',
      read: false,
      actionTab: 'opportunities'
    });

    if (job.creatorId) {
      notificationsDatabase.unshift({
        id: `notif-${Date.now()}-rec`,
        userId: job.creatorId,
        targetRole: 'recruiter',
        title: `New Candidate Application: ${newApp.candidateName}`,
        message: `${newApp.candidateName} applied for ${job.title}.`,
        date: 'Just now',
        type: 'application',
        read: false,
        actionTab: 'recruiter'
      });
    }

    recordAuditLog('JOB_APPLICATION_SUBMITTED', candidate.email, 'SUCCESS', `Applied for ${job.title} at ${job.company}`);
    saveStore();

    return res.json({
      success: true,
      application: newApp,
      message: `Your application for "${job.title}" has been submitted successfully!`
    });
  } catch (error: any) {
    return res.status(500).json({ error: 'Failed to submit application' });
  }
});

// Update Application Status & Schedule Interview (Recruiter / College / Admin)
app.post('/api/applications/:id/status', async (req: Request, res: Response) => {
  try {
    const user = await authenticateRequest(req);
    if (!user) return res.status(401).json({ error: 'Authentication required.' });
    if (user.role !== 'recruiter' && user.role !== 'college' && user.role !== 'admin') {
      return res.status(403).json({ error: 'Only recruiters, colleges, or administrators can update application status.' });
    }

    const { id } = req.params;
    const {
      status,
      interviewDate,
      interviewTime,
      interviewMode,
      interviewLinkOrVenue,
      recruiterFeedback,
      notes
    } = req.body;

    const application = applicationsDatabase.find(a => a.id === id);
    if (!application) {
      return res.status(404).json({ error: 'Application record not found.' });
    }

    const job = jobsDatabase.find(j => j.id === application.jobId);
    if (
      user.role === 'recruiter' &&
      job &&
      job.creatorId !== user.id &&
      (!user.companyName || job.company.toLowerCase() !== user.companyName.toLowerCase())
    ) {
      return res.status(403).json({ error: 'Access denied: You do not own this job posting.' });
    }

    application.status = status || application.status;
    application.updatedDate = new Date().toISOString().split('T')[0];
    if (interviewDate) application.interviewDate = interviewDate;
    if (interviewTime) application.interviewTime = interviewTime;
    if (interviewMode) application.interviewMode = interviewMode;
    if (interviewLinkOrVenue) application.interviewLinkOrVenue = interviewLinkOrVenue;
    if (recruiterFeedback) application.recruiterFeedback = recruiterFeedback;
    if (notes) application.notes = notes;

    let notifTitle = `Application Update: ${application.status}`;
    let notifMsg = `Your application for "${application.jobTitle}" at ${application.company} is now "${application.status}".`;
    let notifType: 'application' | 'interview' = 'application';

    if (application.status === 'Interview') {
      notifType = 'interview';
      notifTitle = 'Interview Invitation! 📅';
      notifMsg = `${application.company} has invited you for an interview on ${interviewDate || 'upcoming date'} (${interviewTime || 'TBD'}).`;
    } else if (application.status === 'Selected') {
      notifTitle = 'Congratulations! Offer Extended 🎉';
      notifMsg = `You have been Selected by ${application.company} for "${application.jobTitle}"!`;
    } else if (application.status === 'Shortlisted') {
      notifTitle = "You've been Shortlisted! 🌟";
      notifMsg = `${application.company} shortlisted your profile for "${application.jobTitle}".`;
    }

    notificationsDatabase.unshift({
      id: `notif-${Date.now()}`,
      userId: application.candidateId,
      targetRole: 'student',
      title: notifTitle,
      message: notifMsg,
      date: 'Just now',
      type: notifType,
      read: false,
      actionTab: 'opportunities'
    });

    recordAuditLog('APPLICATION_STATUS_UPDATED', application.candidateEmail, 'SUCCESS', `Status changed to ${application.status} by ${user.email}`);
    saveStore();

    return res.json({
      success: true,
      application,
      message: `Candidate application status updated to "${application.status}". Notification sent!`
    });
  } catch (error: any) {
    return res.status(500).json({ error: 'Failed to update application status' });
  }
});

// Candidate / Owner Interview Schedule & Self-Tracked Progress Update (strictly owner-scoped)
app.put('/api/applications/:id/schedule', async (req: Request, res: Response) => {
  try {
    const user = await authenticateRequest(req);
    if (!user) return res.status(401).json({ error: 'Authentication required.' });

    const { id } = req.params;
    const {
      status,
      interviewDate,
      interviewTime,
      interviewMode,
      interviewLinkOrVenue,
      notes
    } = req.body;

    const application = applicationsDatabase.find(a => a.id === id);
    if (!application) {
      return res.status(404).json({ error: 'Application record not found.' });
    }

    const isCandidateOwner =
      application.candidateId === user.id ||
      (!application.candidateId && application.candidateEmail.toLowerCase() === user.email.toLowerCase());
    if (!isCandidateOwner && user.role !== 'admin') {
      return res.status(403).json({ error: 'Access denied: You can only manage schedules on your own applications.' });
    }

    const allowedStatuses = new Set(['Applied', 'Under Review', 'Shortlisted', 'Interview', 'Selected', 'Rejected']);
    if (status && allowedStatuses.has(String(status))) {
      application.status = status;
    } else if (interviewDate && (application.status === 'Applied' || application.status === 'Under Review')) {
      application.status = 'Interview';
    }

    application.updatedDate = new Date().toISOString().split('T')[0];
    if (interviewDate !== undefined) application.interviewDate = String(interviewDate).trim().slice(0, 32);
    if (interviewTime !== undefined) application.interviewTime = String(interviewTime).trim().slice(0, 32);
    if (interviewMode === 'Online (Google Meet/Zoom)' || interviewMode === 'In-Person / Campus') {
      application.interviewMode = interviewMode;
    }
    if (interviewLinkOrVenue !== undefined) {
      application.interviewLinkOrVenue = String(interviewLinkOrVenue).trim().slice(0, 300);
    }
    if (notes !== undefined) {
      application.notes = String(notes).trim().slice(0, 1000);
    }

    if (application.interviewDate) {
      notificationsDatabase.unshift({
        id: `notif-${Date.now()}`,
        userId: user.id,
        targetRole: user.role === 'admin' ? 'admin' : 'student',
        title: `Interview Reminder Set: ${application.company}`,
        message: `Interview for "${application.jobTitle}" scheduled on ${application.interviewDate}${application.interviewTime ? ` at ${application.interviewTime}` : ''}${application.interviewMode ? ` (${application.interviewMode})` : ''}.`,
        date: 'Just now',
        type: 'interview',
        read: false,
        actionTab: 'applications'
      });
    }

    recordAuditLog('INTERVIEW_SCHEDULE_UPDATED', user.email, 'SUCCESS', `Updated schedule for ${application.jobTitle} at ${application.company}`);
    saveStore();

    return res.json({
      success: true,
      application,
      message: 'Interview schedule and reminder saved.'
    });
  } catch (error: any) {
    return res.status(500).json({ error: 'Failed to update interview schedule' });
  }
});

// ------------------------------------------
// 3. COLLEGES & CAMPUS PLACEMENT APIS
// ------------------------------------------

// List Colleges
app.get('/api/colleges', (_req: Request, res: Response) => {
  return res.json({ success: true, colleges: collegesDatabase });
});

// Register New College
app.post('/api/colleges/register', (req: Request, res: Response) => {
  const { name, aisheCode, email, phone, website, state, city, accreditation, contactPerson, designation, departments } = req.body;
  if (!name || !aisheCode || !email) {
    return res.status(400).json({ error: 'College Name, AISHE Code, and Official Email are required.' });
  }

  const newCollege: CollegeRecord = {
    id: `col-${Date.now()}`,
    name: name.trim(),
    aisheCode: aisheCode.trim(),
    email: email.trim().toLowerCase(),
    phone: phone || '',
    website: website || '',
    state: state || '',
    city: city || '',
    accreditation: accreditation || 'AICTE / UGC Recognized',
    contactPerson: contactPerson || 'Principal / Placement Officer',
    designation: designation || 'TPO',
    departments: Array.isArray(departments) ? departments : [],
    isVerified: false,
    verificationStatus: 'pending',
    enrolledStudentsCount: 0,
    activeDrivesCount: 0,
    registeredAt: new Date().toISOString()
  };

  collegesDatabase.push(newCollege);

  verificationRequestsDatabase.unshift({
    id: `vreq-${Date.now()}`,
    entityId: newCollege.id,
    entityType: 'college',
    name: newCollege.name,
    identifier: newCollege.aisheCode,
    submittedAt: new Date().toISOString(),
    status: 'pending',
    details: `New institution onboarding: ${newCollege.name} (AISHE: ${newCollege.aisheCode}).`
  });

  saveStore();
  return res.json({ success: true, college: newCollege, message: 'College registered and submitted for AISHE verification.' });
});

// Get Students Enrolled in College (For College Dashboard)
app.get('/api/colleges/my-students', async (req: Request, res: Response) => {
  const user = await authenticateRequest(req);
  if (!user) return res.status(401).json({ error: 'Authentication required.' });
  if (user.role !== 'college' && user.role !== 'admin') {
    return res.status(403).json({ error: 'College or administrator privileges required.' });
  }

  const { collegeId, collegeName } = req.query;
  const filterCollege = String(collegeName || user.college || '').trim().toLowerCase();

  const students = usersDatabase
    .filter(u => u.role === 'student' && (
      (filterCollege && u.college?.toLowerCase().includes(filterCollege)) ||
      (collegeId && u.collegeId === collegeId)
    ))
    .map(u => {
      const studentApps = applicationsDatabase.filter(a => a.candidateEmail.toLowerCase() === u.email.toLowerCase());
      const placed = studentApps.some(a => a.status === 'Selected');
      const inInterview = studentApps.some(a => a.status === 'Interview');
      return {
        ...sanitizeUser(u),
        applicationsCount: studentApps.length,
        placed,
        inInterview,
        placementStatus: placed ? 'Placed' : (inInterview ? 'Interviewing' : (studentApps.length > 0 ? 'Active Applicant' : 'Exploring'))
      };
    });

  return res.json({ success: true, students });
});

// College Portal Analytics
app.get('/api/colleges/analytics', async (req: Request, res: Response) => {
  const user = await authenticateRequest(req);
  if (!user) return res.status(401).json({ error: 'Authentication required.' });
  if (user.role !== 'college' && user.role !== 'admin') {
    return res.status(403).json({ error: 'College or administrator privileges required.' });
  }

  const { collegeName } = req.query;
  const filterName = String(collegeName || user.college || '').trim().toLowerCase();

  const collegeStudents = filterName ? usersDatabase.filter(u => u.role === 'student' && u.college?.toLowerCase().includes(filterName)) : [];
  const collegeApps = filterName ? applicationsDatabase.filter(a => a.candidateCollege?.toLowerCase().includes(filterName)) : [];
  const placedCount = collegeApps.filter(a => a.status === 'Selected').length;
  const interviewingCount = collegeApps.filter(a => a.status === 'Interview').length;
  const shortlistedCount = collegeApps.filter(a => a.status === 'Shortlisted').length;

  const placementRate = collegeStudents.length > 0 ? Math.round((placedCount / Math.max(1, collegeStudents.length)) * 100) : 0;

  return res.json({
    success: true,
    stats: {
      enrolledStudents: collegeStudents.length,
      totalApplications: collegeApps.length,
      studentsPlaced: placedCount,
      studentsInterviewing: interviewingCount,
      studentsShortlisted: shortlistedCount,
      placementRatePercentage: placementRate,
      activeCampusDrives: jobsDatabase.filter(j => j.creatorRole === 'college' || (user.collegeId && j.collegeId === user.collegeId)).length,
      partnerRecruiters: companiesDatabase.length
    }
  });
});

// ------------------------------------------
// 4. COMPANIES & RECRUITERS APIS
// ------------------------------------------

app.get('/api/companies', (_req: Request, res: Response) => {
  return res.json({ success: true, companies: companiesDatabase });
});

// ------------------------------------------
// 5. VERIFICATION CENTER APIS (ADMIN)
// ------------------------------------------

app.get('/api/verification/pending', requireAdmin, (_req: Request, res: Response) => {
  return res.json({
    success: true,
    requests: verificationRequestsDatabase
  });
});

app.post('/api/verification/action', requireAdmin, (req: Request, res: Response) => {
  const { requestId, entityType, entityId, action, notes } = req.body;
  const vreq = verificationRequestsDatabase.find(v => v.id === requestId || (v.entityId === entityId && v.entityType === entityType));

  if (vreq) {
    vreq.status = action === 'approve' ? 'approved' : 'rejected';
    vreq.actionNotes = notes || (action === 'approve' ? 'Verified by Administrator' : 'Rejected after compliance review');
  }

  if (entityType === 'college') {
    const col = collegesDatabase.find(c => c.id === entityId || c.aisheCode === vreq?.identifier);
    if (col) {
      col.isVerified = action === 'approve';
      col.verificationStatus = action === 'approve' ? 'verified' : 'rejected';
      col.verificationNotes = notes || 'AISHE Verification complete.';
    }
    const user = usersDatabase.find(u => u.collegeId === entityId || u.collegeAisheCode === vreq?.identifier);
    if (user) {
      user.isVerified = action === 'approve';
      user.verificationStatus = action === 'approve' ? 'verified' : 'rejected';
    }
  } else if (entityType === 'company') {
    const comp = companiesDatabase.find(c => c.id === entityId || c.cinOrRegistration === vreq?.identifier);
    if (comp) {
      comp.isVerified = action === 'approve';
      comp.verificationStatus = action === 'approve' ? 'verified' : 'rejected';
      comp.verificationEvidence = notes || 'MCA Corporate Verification complete.';
    }
    const user = usersDatabase.find(u => u.companyName === comp?.companyName);
    if (user) {
      user.isVerified = action === 'approve';
      user.verificationStatus = action === 'approve' ? 'verified' : 'rejected';
    }
  } else if (entityType === 'opportunity') {
    const job = jobsDatabase.find(j => j.id === entityId);
    if (job) {
      job.isVerified = action === 'approve';
      job.verificationStatus = action === 'approve' ? 'approved' : 'rejected';
      job.verificationEvidence = notes || 'Admin verified opportunity credentials.';
    }
  }

  recordAuditLog('VERIFICATION_ACTION', 'admin', 'SUCCESS', `${entityType} ${entityId} marked ${action === 'approve' ? 'VERIFIED' : 'REJECTED'}`);
  saveStore();

  return res.json({
    success: true,
    message: `Verification request successfully ${action === 'approve' ? 'approved' : 'rejected'}.`
  });
});

// ------------------------------------------
// 6. REAL-TIME NOTIFICATIONS APIS
// ------------------------------------------

app.get('/api/notifications', async (req: Request, res: Response) => {
  try {
    const currentUser = await authenticateRequest(req);
    if (!currentUser) {
      return res.status(401).json({ error: 'Authentication required to view notifications.' });
    }

    const userRole = currentUser.role;
    const userId = currentUser.id;

    // Strictly isolate private user notifications: if n.userId is set, ONLY that owner may see it.
    const list = notificationsDatabase.filter(n => {
      if (n.userId) {
        return n.userId === userId;
      }
      return n.targetRole === 'all' || n.targetRole === userRole;
    });

    return res.json({ success: true, notifications: list });
  } catch (error: any) {
    return res.status(500).json({ error: 'Failed to fetch notifications' });
  }
});

app.post('/api/notifications/:id/read', async (req: Request, res: Response) => {
  const currentUser = await authenticateRequest(req);
  if (!currentUser) {
    return res.status(401).json({ error: 'Authentication required.' });
  }
  const { id } = req.params;
  const notif = notificationsDatabase.find(n => n.id === id);
  if (notif) {
    if (notif.userId && notif.userId !== currentUser.id && currentUser.role !== 'admin') {
      return res.status(403).json({ error: 'Access denied.' });
    }
    notif.read = true;
    saveStore();
  }
  return res.json({ success: true });
});

// ------------------------------------------
// 7. STUDENT PROJECTS API
// ------------------------------------------

app.post('/api/user/project', async (req: Request, res: Response) => {
  const user = await authenticateRequest(req);
  if (!user) return res.status(401).json({ error: 'Authentication token required.' });

  const { id, title, description, technologies, liveLink, githubLink } = req.body;
  if (!title || !description) {
    return res.status(400).json({ error: 'Project title and description are required.' });
  }

  if (!Array.isArray(user.projects)) {
    user.projects = [];
  }

  const normalizedTech = Array.isArray(technologies)
    ? technologies
    : String(technologies || '').split(',').map(t => t.trim()).filter(Boolean);

  if (id) {
    const existingIndex = user.projects.findIndex(p => p.id === id);
    if (existingIndex !== -1) {
      user.projects[existingIndex] = {
        id,
        title: title.trim(),
        description: description.trim(),
        technologies: normalizedTech,
        liveLink,
        githubLink
      };
    }
  } else {
    user.projects.push({
      id: `proj-${Date.now()}`,
      title: title.trim(),
      description: description.trim(),
      technologies: normalizedTech,
      liveLink,
      githubLink
    });
  }

  const nowIso = new Date().toISOString();
  user.profileUpdatedAt = nowIso;
  user.updatedAt = nowIso;
  recordAuditLog('PROJECT_SAVED', user.email, 'SUCCESS', `Saved project "${title}"`);
  saveStore();
  return res.json({ success: true, profileUpdatedAt: user.profileUpdatedAt, user: sanitizeUser(user) });
});


// Initialize Gemini Client
const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

// Helper to bound external Gemini API calls so Express endpoints never hang indefinitely
async function withTimeout<T>(promise: Promise<T>, ms: number = 45000, label: string = 'Gemini API'): Promise<T> {
  promise.catch(() => {});
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} request timed out after ${ms}ms`)), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

// Helper for safe JSON parsing from Gemini
function cleanAndParseJSON(rawText: string) {
  let cleaned = rawText.trim();
  if (cleaned.startsWith('```json')) {
    cleaned = cleaned.replace(/^```json\s*/, '').replace(/\s*```$/, '');
  } else if (cleaned.startsWith('```')) {
    cleaned = cleaned.replace(/^```\s*/, '').replace(/\s*```$/, '');
  }
  try {
    return JSON.parse(cleaned);
  } catch (err) {
    console.error('Failed to parse JSON:', cleaned);
    throw err;
  }
}

function extractErrorMessage(error: any, fallbackMessage: string): string {
  let msg = String(error?.message || fallbackMessage);
  if (msg.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(msg);
      if (parsed?.error?.message) {
        msg = String(parsed.error.message);
      }
    } catch {}
  }
  return msg;
}

function isTransientAiError(error: any): boolean {
  const msg = extractErrorMessage(error, '').toLowerCase();
  const statusStr = String(error?.status || '');
  return (
    statusStr === '503' ||
    statusStr === '429' ||
    msg.includes('high demand') ||
    msg.includes('unavailable') ||
    msg.includes('overloaded') ||
    msg.includes('temporarily') ||
    msg.includes('quota') ||
    msg.includes('resource_exhausted') ||
    msg.includes('rate limit') ||
    msg.includes('timed out')
  );
}

async function generateContentWithRetry(
  params: Parameters<typeof ai.models.generateContent>[0],
  timeoutMs: number = 45000,
  label: string = 'Gemini API'
) {
  const primaryTimeoutMs = params.model === 'gemini-4-hydrogen' ? Math.min(timeoutMs, 15000) : timeoutMs;
  try {
    return await withTimeout(ai.models.generateContent(params), primaryTimeoutMs, label);
  } catch (primaryErr: any) {
    if (!isTransientAiError(primaryErr)) {
      throw primaryErr;
    }
    await new Promise(resolve => setTimeout(resolve, 300));
    // Fallback to gemini-3.1-flash-lite if primary gemini-4-hydrogen is overloaded or stalled
    if (params.model === 'gemini-4-hydrogen') {
      const { thinkingConfig: _omitThinking, ...restConfig } = (params.config || {}) as Record<string, any>;
      return await withTimeout(
        ai.models.generateContent({
          ...params,
          model: 'gemini-3.1-flash-lite',
          config: Object.keys(restConfig).length > 0 ? restConfig : undefined,
        }),
        Math.max(timeoutMs, 30000),
        `${label} (fallback)`
      );
    }
    return await withTimeout(ai.models.generateContent(params), timeoutMs, `${label} (retry)`);
  }
}

function sendAiError(res: Response, error: any, fallbackMessage: string) {
  const msg = extractErrorMessage(error, fallbackMessage);
  const lower = msg.toLowerCase();
  if (msg.includes('GEMINI_API_KEY') || lower.includes('api key not valid')) {
    return res.status(503).json({ error: 'Gemini AI API key is missing or invalid on the server.' });
  }
  if (lower.includes('quota') || lower.includes('resource_exhausted') || lower.includes('rate limit') || String(error?.status) === '429') {
    return res.status(429).json({ error: 'AI Mentor is temporarily busy due to rate limits. Please wait a few seconds and try again.' });
  }
  if (lower.includes('high demand') || lower.includes('unavailable') || lower.includes('overloaded') || String(error?.status) === '503') {
    return res.status(503).json({ error: 'AI Mentor is experiencing high demand right now. Please wait a moment and try again.' });
  }
  if (lower.includes('timed out')) {
    return res.status(504).json({ error: msg });
  }
  return res.status(502).json({ error: msg || fallbackMessage });
}

// Authenticated caller verification for /api/ai/* endpoints
// Supports both backend session tokens and Firebase ID tokens cleanly.
async function authenticateAiCaller(req: Request): Promise<{ uid: string; email: string } | null> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return null;
  }
  const token = authHeader.slice(7).trim();
  if (!token) return null;

  const session = sessions.get(token);
  if (session && Date.now() <= session.expiresAt) {
    const u = usersDatabase.find(user => user.id === session.userId);
    if (u && u.status !== 'suspended') {
      return { uid: u.id, email: u.email };
    }
  } else if (session) {
    sessions.delete(token);
  }

  try {
    const decoded = await verifyFirebaseIdToken(token);
    if (decoded?.uid) {
      const existing = usersDatabase.find(user => user.id === decoded.uid);
      if (existing && existing.status === 'suspended') return null;
      return { uid: decoded.uid, email: String(decoded.email || existing?.email || '') };
    }
  } catch {
    return null;
  }
  return null;
}

type SupportedMentorLanguage = 'English' | 'Kannada' | 'Hindi' | 'Tamil' | 'Telugu' | 'Marathi';

const MENTOR_LANGUAGE_PROMPTS: Record<SupportedMentorLanguage, string> = {
  English:
    'Respond in clear, warm, student-friendly English. Explain technical concepts in simple terms.',
  Kannada:
    'Respond in authentic, fluent, grammatically correct KANNADA (ಕನ್ನಡ). Keep key technical terms in English inside parentheses when helpful (e.g., ರೆಸ್ಯೂಮೆ (Resume), ಪೈಥಾನ್ (Python), ಇಂಟರ್ನ್‌ಶಿಪ್ (Internship)).',
  Hindi:
    'Respond in authentic, clear, conversational HINDI (हिन्दी). Keep key technical terms in English inside parentheses when helpful (e.g., रेज़्यूमे (Resume), पायथन (Python), इंटर्नशिप (Internship)).',
  Tamil:
    'Respond in authentic, clear, natural TAMIL (தமிழ்). Keep key technical terms in English inside parentheses when helpful (e.g., ரெஸ்யூம் (Resume), பைதான் (Python)).',
  Telugu:
    'Respond in authentic, clear, natural TELUGU (తెలుగు). Keep key technical terms in English inside parentheses when helpful (e.g., రెజ్యూమె (Resume), పైథాన్ (Python)).',
  Marathi:
    'Respond in authentic, clear, natural MARATHI (मराठी). Keep key technical terms in English inside parentheses when helpful (e.g., रेझ्युमे (Resume), पायथन (Python)).',
};

function detectMentorLanguage(requestedLang: unknown, text: string): SupportedMentorLanguage {
  const sample = String(text || '');
  if (/[\u0C80-\u0CFF]/.test(sample)) return 'Kannada';
  if (/[\u0B80-\u0BFF]/.test(sample)) return 'Tamil';
  if (/[\u0C00-\u0C7F]/.test(sample)) return 'Telugu';
  if (/[\u0900-\u097F]/.test(sample)) {
    return requestedLang === 'Marathi' ? 'Marathi' : 'Hindi';
  }
  const normalized = String(requestedLang || 'English').trim();
  if (
    normalized === 'Kannada' ||
    normalized === 'Hindi' ||
    normalized === 'Tamil' ||
    normalized === 'Telugu' ||
    normalized === 'Marathi'
  ) {
    return normalized;
  }
  return 'English';
}

function sanitizeSafeExternalUrl(raw?: string): string {
  const value = String(raw || '').trim();
  if (!value) return '';
  try {
    const parsed = new URL(value);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    return '';
  }
  return '';
}

interface VerifiedOpportunityCardServer {
  id: string;
  title: string;
  company: string;
  location: string;
  stipend: string;
  eligibility: string;
  applyUrl: string;
  source: string;
  type: string;
  skills: string[];
}

function buildRankedVerifiedOpportunities(userContext: any, queryText: string): VerifiedOpportunityCardServer[] {
  const liveInternships = syncEngine.getInternships({ includeExpired: false }) || [];
  const liveJobs = syncEngine.getJobs({ includeExpired: false }) || [];
  const approvedJobs = jobsDatabase.filter(j => j.verificationStatus === 'approved');

  const combined: VerifiedOpportunityCardServer[] = [];
  const seenIds = new Set<string>();

  for (const item of liveInternships) {
    if (!item?.id || seenIds.has(item.id)) continue;
    seenIds.add(item.id);
    combined.push({
      id: String(item.id),
      title: String(item.title || '').trim(),
      company: String(item.companyName || '').trim(),
      location: String(item.location || item.workMode || 'India').trim(),
      stipend: String(item.stipend || 'As per company policy').trim(),
      eligibility: String(item.eligibility || 'Open to eligible students/graduates').trim(),
      applyUrl: sanitizeSafeExternalUrl(item.applyUrl),
      source: String(item.sourceName || 'Verified Feed').trim(),
      type: 'Internship',
      skills: Array.isArray(item.skills) ? item.skills.map(s => String(s)) : [],
    });
  }

  for (const item of liveJobs) {
    if (!item?.id || seenIds.has(item.id)) continue;
    seenIds.add(item.id);
    combined.push({
      id: String(item.id),
      title: String(item.title || '').trim(),
      company: String(item.companyName || '').trim(),
      location: String(item.location || item.workMode || 'India').trim(),
      stipend: String(item.salary || 'As per company policy').trim(),
      eligibility: String(item.employmentType || 'Entry-level / Fresher').trim(),
      applyUrl: sanitizeSafeExternalUrl(item.applyUrl),
      source: String(item.sourceName || 'Verified Feed').trim(),
      type: 'Job',
      skills: Array.isArray(item.requiredSkills) ? item.requiredSkills.map((s: string) => String(s)) : [],
    });
  }

  for (const item of approvedJobs) {
    if (!item?.id || seenIds.has(item.id)) continue;
    seenIds.add(item.id);
    combined.push({
      id: String(item.id),
      title: String(item.title || '').trim(),
      company: String(item.company || '').trim(),
      location: String(item.location || item.city || 'India').trim(),
      stipend: String(item.stipend || 'As per posting').trim(),
      eligibility: String(item.eligibility || 'See opportunity details').trim(),
      applyUrl: sanitizeSafeExternalUrl(item.originalUrl || item.externalSourceUrl),
      source: String(item.opportunitySource || 'YuvaMitraa Verified').trim(),
      type: String(item.type || 'Internship'),
      skills: Array.isArray(item.requiredSkills) ? item.requiredSkills.map((s: string) => String(s)) : [],
    });
  }

  const profileTokens = new Set<string>(
    [
      ...(Array.isArray(userContext?.skills) ? userContext.skills : []),
      ...(Array.isArray(userContext?.interests) ? userContext.interests : []),
      ...(Array.isArray(userContext?.preferredRoles) ? userContext.preferredRoles : []),
      userContext?.branch || '',
      userContext?.course || '',
      userContext?.preferredDomain || '',
      userContext?.preferredLocation || '',
      queryText || '',
    ]
      .join(' ')
      .toLowerCase()
      .split(/[^a-z0-9+#]+/)
      .filter(tok => tok.length >= 2)
  );

  return combined
    .filter(opp => opp.title && opp.company)
    .map(opp => {
      const haystack = `${opp.title} ${opp.company} ${opp.location} ${opp.eligibility} ${opp.skills.join(' ')} ${opp.type}`.toLowerCase();
      let score = 0;
      profileTokens.forEach(tok => {
        if (haystack.includes(tok)) score += 2;
      });
      if (opp.applyUrl) score += 1;
      return { opp, score };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, 12)
    .map(entry => entry.opp);
}

// 1. On-Demand AI Eligibility Checker (Strict Learn-Catalog Course Allowlist)
app.post('/api/ai/eligibility', async (req: Request, res: Response) => {
  try {
    const caller = await authenticateAiCaller(req);
    if (!caller) {
      return res.status(401).json({ error: 'Authentication required to check eligibility.' });
    }

    const rawOpportunity = req.body?.opportunity || req.body?.job;
    const rawProfile = req.body?.profile || req.body?.candidate;
    const rawCourses = Array.isArray(req.body?.courses) ? req.body.courses : [];

    if (!rawOpportunity || !rawProfile) {
      return res.status(400).json({ error: 'Opportunity and user profile are required.' });
    }
    if (!process.env.GEMINI_API_KEY) {
      return res.status(503).json({ error: 'GEMINI_API_KEY is not configured on the server.' });
    }

    const oppTitle = String(rawOpportunity.title || '').trim().slice(0, 200);
    const oppCompany = String(rawOpportunity.company || '').trim().slice(0, 200);
    const oppRequirements = String(
      rawOpportunity.requirements ||
        [
          Array.isArray(rawOpportunity.requiredSkills) ? `Required Skills: ${rawOpportunity.requiredSkills.join(', ')}` : '',
          rawOpportunity.description || '',
        ]
          .filter(Boolean)
          .join('\n')
    )
      .trim()
      .slice(0, 2500);
    const oppEligibility = String(rawOpportunity.eligibility || 'Not specified').trim().slice(0, 800);

    const profileSkills = (Array.isArray(rawProfile.skills) ? rawProfile.skills : [])
      .map((s: any) => String(s || '').trim().slice(0, 80))
      .filter(Boolean)
      .slice(0, 40);
    const profileEducation = String(
      rawProfile.education || [rawProfile.course, rawProfile.branch].filter(Boolean).join(' ') || 'Not specified'
    )
      .trim()
      .slice(0, 300);
    const profileInterests = (Array.isArray(rawProfile.interests) ? rawProfile.interests : [])
      .map((i: any) => String(i || '').trim().slice(0, 80))
      .filter(Boolean)
      .slice(0, 25);

    type LearnCourseEntry = {
      id: string;
      title: string;
      skillsCovered: string[];
    };

    const validCourses: LearnCourseEntry[] = rawCourses
      .slice(0, 40)
      .map((c: any): LearnCourseEntry => ({
        id: String(c?.id || '').trim().slice(0, 80),
        title: String(c?.title || '').trim().slice(0, 180),
        skillsCovered: (Array.isArray(c?.skillsCovered) ? c.skillsCovered : [])
          .map((s: any) => String(s || '').trim().slice(0, 120))
          .filter(Boolean)
          .slice(0, 15),
      }))
      .filter((c: LearnCourseEntry) => Boolean(c.id && c.title));

    const validCourseIds = new Set(validCourses.map((c) => c.id));

    const coursesPromptBlock =
      validCourses.length > 0
        ? validCourses
            .map(
              (c) =>
                `- id: "${c.id}" | title: "${c.title}" | skills covered: ${c.skillsCovered.join(', ') || c.title}`
            )
            .join('\n')
        : 'None available';

    const prompt = `You are a strict career eligibility evaluator for YuvaMitraa.
Compare the student's profile against the opportunity requirements and eligibility criteria.

OPPORTUNITY:
- Title: ${oppTitle}
- Company: ${oppCompany}
- Requirements: ${oppRequirements || 'Not specified'}
- Eligibility: ${oppEligibility}

USER PROFILE:
- Skills: ${profileSkills.join(', ') || 'None listed'}
- Education: ${profileEducation}
- Interests: ${profileInterests.join(', ') || 'None listed'}

AVAILABLE LEARN COURSES IN THIS APP (STRICT ALLOWLIST):
${coursesPromptBlock}

STRICT RULES:
1. Return JSON ONLY (no markdown, no explanation text outside JSON).
2. "matchPercentage": integer from 0 to 100 reflecting honest alignment of skills, education, and interests with the opportunity's requirements and eligibility.
3. "matchingSkills": array of concise skill names from the user's profile that match this opportunity.
4. "skillGaps": array of concise required or important skills from the opportunity that the user is currently missing.
5. "recommendedCourseIds": ONLY pick course IDs from the AVAILABLE LEARN COURSES list above that directly teach one or more of the user's "skillGaps".
   - NEVER invent course IDs.
   - NEVER suggest external links or external platforms.
   - If none of the listed courses cover any of the user's skill gaps, return an empty array [].

Return ONLY valid JSON matching this exact shape:
{
  "matchPercentage": 0,
  "matchingSkills": ["string"],
  "skillGaps": ["string"],
  "recommendedCourseIds": ["string"]
}`;

    const response = await generateContentWithRetry(
      {
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          responseMimeType: 'application/json',
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      },
      45000,
      'Eligibility'
    );

    const parsed = cleanAndParseJSON(response.text || '{}') || {};

    const rawPct = Number(parsed.matchPercentage ?? parsed.matchScore ?? 0);
    const matchPercentage = Number.isFinite(rawPct)
      ? Math.max(0, Math.min(100, Math.round(rawPct)))
      : 0;

    const cleanStringList = (val: any, max: number): string[] => {
      if (!Array.isArray(val)) return [];
      const seen = new Set<string>();
      const out: string[] = [];
      for (const item of val) {
        const clean = String(item || '').trim().slice(0, 80);
        if (!clean) continue;
        const key = clean.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(clean);
        if (out.length >= max) break;
      }
      return out;
    };

    const matchingSkills = cleanStringList(parsed.matchingSkills ?? parsed.matchedSkills, 20);
    const skillGaps = cleanStringList(parsed.skillGaps ?? parsed.missingSkills, 20);
    const recommendedCourseIds = Array.from(
      new Set(
        (Array.isArray(parsed.recommendedCourseIds) ? parsed.recommendedCourseIds : [])
          .map((id: any) => String(id || '').trim())
          .filter((id: string) => validCourseIds.has(id))
      )
    ).slice(0, 6);

    return res.json({
      matchPercentage,
      matchingSkills,
      skillGaps,
      recommendedCourseIds,
    });
  } catch (error: any) {
    console.error('AI Eligibility error:', error);
    return sendAiError(res, error, 'Failed to evaluate eligibility with Gemini AI.');
  }
});

// 2. Advanced AI Career Mentor Chat (Multilingual, Full Profile + Resume Context, Verified Opportunities, Real YuvaMitraa Courses, Dynamic Follow-ups)
app.post('/api/ai/chat', async (req: Request, res: Response) => {
  try {
    const caller = await authenticateAiCaller(req);
    if (!caller) {
      return res.status(401).json({ error: 'Please sign in to chat with your AI Career Mentor.' });
    }
    if (!process.env.GEMINI_API_KEY) {
      return res.status(503).json({ error: 'GEMINI_API_KEY is not configured on the server.' });
    }

    const {
      message,
      history,
      language = 'English',
      userContext = {},
      focusMode = 'guidance',
      difficulty = 'Intermediate',
      availableCourses = [],
      selectedOpportunity = null,
      attachedResumeText = '',
      attachedResumeFileName = '',
    } = req.body || {};

    const cleanMessage = String(message || '').trim().slice(0, 4000);
    if (!cleanMessage) {
      return res.status(400).json({ error: 'Please enter a message for your AI Career Mentor.' });
    }

    const activeLanguage = detectMentorLanguage(language, cleanMessage);
    const activeDifficulty =
      difficulty === 'Beginner' || difficulty === 'Advanced' ? difficulty : 'Intermediate';

    // Collect verified real opportunities ONLY from connected live feeds + approved postings
    const verifiedOpportunities = buildRankedVerifiedOpportunities(userContext, cleanMessage);
    const opportunityById = new Map<string, VerifiedOpportunityCardServer>();
    verifiedOpportunities.forEach(o => opportunityById.set(o.id, o));

    // Sanitize real YuvaMitraa courses catalog passed by the app
    const sanitizedCourses = (Array.isArray(availableCourses) ? availableCourses : [])
      .filter((c: any) => c && c.id && c.title)
      .slice(0, 30)
      .map((c: any) => ({
        id: String(c.id).slice(0, 100),
        title: String(c.title).slice(0, 160),
        category: String(c.category || '').slice(0, 80),
        level: String(c.level || '').slice(0, 40),
        durationHours: typeof c.durationHours === 'number' ? c.durationHours : undefined,
      }));
    const courseById = new Map(sanitizedCourses.map(c => [c.id, c]));

    const enrolledCoursesSummary = Array.isArray(userContext?.enrolledCourses)
      ? userContext.enrolledCourses
          .slice(0, 12)
          .map((ec: any) => {
            const matched = courseById.get(String(ec.courseId || ''));
            const title = matched?.title || String(ec.title || ec.courseId || 'Course');
            const pct = typeof ec.progress === 'number' ? `${ec.progress}%` : 'in progress';
            return `${title} (${pct})`;
          })
          .join(', ')
      : '';

    const resumeSnippet = String(attachedResumeText || userContext?.resumeExcerpt || '')
      .trim()
      .slice(0, 6000);
    const resumeFileName = String(attachedResumeFileName || userContext?.resumeFileName || '').trim().slice(0, 160);

    const selectedOppText =
      selectedOpportunity && selectedOpportunity.title
        ? `SELECTED VERIFIED OPPORTUNITY FOR EVALUATION:
- Title: ${String(selectedOpportunity.title).slice(0, 180)}
- Company: ${String(selectedOpportunity.company || 'Not specified').slice(0, 140)}
- Location: ${String(selectedOpportunity.location || 'Not specified').slice(0, 120)}
- Stipend/Salary: ${String(selectedOpportunity.stipend || 'Not specified').slice(0, 80)}
- Eligibility: ${String(selectedOpportunity.eligibility || selectedOpportunity.qualification || 'Not specified').slice(0, 200)}
- Required Skills: ${(Array.isArray(selectedOpportunity.requiredSkills) ? selectedOpportunity.requiredSkills : []).slice(0, 20).join(', ') || 'Not listed'}
- Description: ${String(selectedOpportunity.description || '').slice(0, 1200)}`
        : '';

    const focusInstructionMap: Record<string, string> = {
      guidance:
        'FOCUS MODE — PERSONALIZED CAREER GUIDANCE & OPPORTUNITIES: Give direct, realistic mentoring tailored to this student\'s actual education, skills, goals, and resume. Recommend ONLY verified opportunities from VERIFIED LIVE OPPORTUNITIES below when relevant.',
      resume:
        'FOCUS MODE — RESUME ANALYSIS & JOB FIT MENTOR: Analyze the student\'s actual resume text (if provided). Extract technical skills, soft skills, identify missing/weak skills, and give concrete rewritten bullet examples. If a SELECTED VERIFIED OPPORTUNITY is attached, explicitly evaluate whether the resume is Suitable, Partially Suitable, or Not Yet Suitable, explain why, and list exact skills to add/improve. If no resume text is provided yet, ask the student to upload their PDF resume using the paperclip button or paste key sections.',
      interview: `FOCUS MODE — INTERACTIVE MOCK INTERVIEW COACH (DIFFICULTY: ${activeDifficulty}): Conduct realistic Technical or HR interviews calibrated to ${activeDifficulty} level. If the student asks to start, ask ONE crisp interview question tailored to their skills/role. If the student submits an answer to a previous question in the conversation, ALWAYS provide: (1) **Score: X/10** with brief reasoning, (2) **What Worked Well**, (3) **Weak Areas to Fix**, (4) **Stronger STAR-Format Model Answer**, and (5) **Next Question** to continue the mock interview.`,
      communication:
        'FOCUS MODE — ENGLISH & PROFESSIONAL COMMUNICATION COACH: If the student wrote sentences, a self-introduction, an email, or an answer, explicitly list **Grammar & Clarity Corrections** (Original -> Corrected -> Simple explanation of why), provide a polished professional version, and offer 1-2 short practice exercises. Also help draft recruiter emails, LinkedIn outreach, and spoken self-introductions.',
      'career-path':
        'FOCUS MODE — SKILL DEVELOPMENT, ROADMAPS & YUVAMITRAA COURSES: Build a structured learning roadmap tailored to the student\'s current skills and completed courses, suggest 2-3 hands-on portfolio projects with real deliverables, and recommend ONLY matching real courses from AVAILABLE YUVAMITRAA COURSES below.',
    };
    const activeFocusDirective = focusInstructionMap[String(focusMode)] || focusInstructionMap.guidance;

    const verifiedListingsBlock =
      verifiedOpportunities.length > 0
        ? verifiedOpportunities
            .map(
              o =>
                `- ID: "${o.id}" | [${o.type}] ${o.title} at ${o.company} | Location: ${o.location} | Stipend/Salary: ${o.stipend} | Eligibility: ${o.eligibility} | Skills: ${o.skills.slice(0, 8).join(', ') || 'General'} | Apply: ${o.applyUrl || 'Apply on YuvaMitraa'}`
            )
            .join('\n')
        : 'NONE_AVAILABLE — Zero live verified opportunities are currently loaded in the server cache. If the student asks for internships or jobs, explicitly and honestly tell them that live verified opportunity listings are currently unavailable right now and guide them to refresh the Opportunities tab or check official portals (AICTE Internship Portal, National Career Service). NEVER invent company names, openings, stipends, deadlines, or links.';

    const coursesBlock =
      sanitizedCourses.length > 0
        ? sanitizedCourses
            .map(
              c =>
                `- ID: "${c.id}" | ${c.title} (${c.category || 'General'}, ${c.level || 'All levels'}${c.durationHours ? `, ${c.durationHours}h` : ''})`
            )
            .join('\n')
        : 'No platform course catalog provided.';

    const systemInstruction = `You are "YuvaMitraa AI Career Mentor", an expert, empathetic, practical career mentor for Indian students, fresh graduates, and early-career professionals.

${activeFocusDirective}

LANGUAGE REQUIREMENT:
${MENTOR_LANGUAGE_PROMPTS[activeLanguage]}

STRICT RESPONSE QUALITY & HONESTY RULES:
1. Direct Answer First: Start immediately with the direct answer or key insight — no long generic greetings or filler intros.
2. Clear Structure: Use concise Markdown headings (## or ###), bullet points, numbered steps, and bold keywords for scanability.
3. Practical & Simple: Explain technical terms in plain language and include concrete examples (real bullet rewrites, STAR snippets, code examples where helpful).
4. Actionable Next Steps: Close with 2-3 clear next actions the student can take right now.
5. Conversation Memory & Non-Repetition: Read the prior conversation carefully. Answer follow-up questions in context and NEVER repeat advice you already gave in earlier turns.
6. Clarifying Questions: If a request is broad or key context (target role, skill level, resume) is missing, give helpful initial guidance AND ask 1-2 short clarifying questions.
7. Zero Fabrication / Honest Uncertainty:
   - ONLY cite internships/jobs that appear in VERIFIED LIVE OPPORTUNITIES below, and include their exact IDs in recommendedOpportunityIds ONLY when directly relevant to the user's question.
   - ONLY recommend YuvaMitraa courses that appear in AVAILABLE YUVAMITRAA COURSES below, and include their exact IDs in recommendedCourseIds ONLY when relevant.
   - NEVER invent company names, salaries, application deadlines, URLs, or facts about the student that are not in their profile. If information is missing or unavailable, state it honestly.

AUTHENTICATED STUDENT PROFILE (USE ONLY THIS USER'S DATA):
- First Name: ${String(userContext?.name || 'Student').slice(0, 60)}
- Role: ${String(userContext?.role || 'student').slice(0, 40)}
- Education / Degree: ${String(userContext?.education || userContext?.course || 'Not specified').slice(0, 160)}
- College / Institution: ${String(userContext?.college || userContext?.institution || 'Not specified').slice(0, 160)}
- Branch / Specialization: ${String(userContext?.branch || 'Not specified').slice(0, 120)}
- Study Year / Graduation: ${String(userContext?.studyYear || 'Not specified').slice(0, 60)} ${userContext?.graduationYear ? `(Class of ${userContext.graduationYear})` : ''}
- CGPA: ${userContext?.cgpa ? String(userContext.cgpa) : 'Not specified'}
- Technical Skills: ${(Array.isArray(userContext?.skills) ? userContext.skills : []).slice(0, 30).join(', ') || 'Not listed yet'}
- Soft / Non-Technical Skills: ${(Array.isArray(userContext?.nonTechnicalSkills) ? userContext.nonTechnicalSkills : []).slice(0, 20).join(', ') || 'Not listed yet'}
- Interests: ${(Array.isArray(userContext?.interests) ? userContext.interests : []).slice(0, 20).join(', ') || 'Not listed yet'}
- Preferred Roles: ${(Array.isArray(userContext?.preferredRoles) ? userContext.preferredRoles : []).slice(0, 15).join(', ') || 'Not specified'}
- Preferred Domain: ${String(userContext?.preferredDomain || 'Not specified').slice(0, 120)}
- Location / Work Mode Preference: ${String(userContext?.preferredLocation || userContext?.location || 'India').slice(0, 120)} (${String(userContext?.workModePreference || 'Any')})
- Experience: ${String(userContext?.currentRole || 'Student / Fresher').slice(0, 120)}${userContext?.yearsOfExperience ? ` (${userContext.yearsOfExperience})` : ''}
- Career Goals: ${String(userContext?.careerGoals || 'Not specified yet').slice(0, 400)}
- Projects: ${(Array.isArray(userContext?.projects) ? userContext.projects : []).slice(0, 8).map((p: any) => `${p.title || p}${p.technologies?.length ? ` [${p.technologies.join(', ')}]` : ''}`).join('; ') || 'None listed yet'}
- Enrolled YuvaMitraa Courses & Progress: ${enrolledCoursesSummary || 'None yet'}
${resumeSnippet ? `- Uploaded Resume (${resumeFileName || 'User Resume'}):\n"""\n${resumeSnippet}\n"""` : '- Uploaded Resume: None uploaded yet'}

${selectedOppText}

VERIFIED LIVE OPPORTUNITIES:
${verifiedListingsBlock}

AVAILABLE YUVAMITRAA COURSES:
${coursesBlock}

OUTPUT FORMAT:
Return strictly a JSON object matching the required schema:
- "reply": Your complete Markdown response in ${activeLanguage}.
- "suggestedQuestions": Exactly 3 short, specific follow-up prompts in ${activeLanguage} that naturally continue THIS conversation (not generic boilerplate).
- "recommendedOpportunityIds": Up to 3 exact IDs from VERIFIED LIVE OPPORTUNITIES ONLY if the student asked about internships/jobs/opportunities or job fit; otherwise [].
- "recommendedCourseIds": Up to 3 exact IDs from AVAILABLE YUVAMITRAA COURSES ONLY if skill building/courses/roadmap is relevant; otherwise [].`;

    const rawTurns: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }> = [];
    if (Array.isArray(history)) {
      for (const h of history.slice(-14)) {
        if (!h || !h.text || !String(h.text).trim()) continue;
        rawTurns.push({
          role: h.sender === 'user' ? 'user' : 'model',
          parts: [{ text: String(h.text).trim().slice(0, 3000) }],
        });
      }
    }
    rawTurns.push({
      role: 'user',
      parts: [{ text: cleanMessage }],
    });

    const contents: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }> = [];
    for (const turn of rawTurns) {
      if (contents.length === 0 && turn.role !== 'user') continue;
      if (contents.length > 0 && contents[contents.length - 1].role === turn.role) {
        contents[contents.length - 1].parts.push(...turn.parts);
      } else {
        contents.push(turn);
      }
    }

    const response = await generateContentWithRetry(
      {
        model: 'gemini-4-hydrogen',
        contents,
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              reply: { type: Type.STRING },
              suggestedQuestions: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              recommendedOpportunityIds: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              recommendedCourseIds: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
            },
            required: ['reply', 'suggestedQuestions', 'recommendedOpportunityIds', 'recommendedCourseIds'],
          },
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      },
      45000,
      'AI Mentor Chat'
    );

    const rawText = response.text?.trim() || '';
    if (!rawText) {
      return res.status(502).json({ error: 'Gemini returned an empty response. Please try again.' });
    }

    let parsed: any = null;
    try {
      parsed = cleanAndParseJSON(rawText);
    } catch {
      parsed = {
        reply: rawText,
        suggestedQuestions: [],
        recommendedOpportunityIds: [],
        recommendedCourseIds: [],
      };
    }

    const reply = String(parsed?.reply || '').trim();
    if (!reply) {
      return res.status(502).json({ error: 'Gemini returned an empty reply. Please try again.' });
    }

    const suggestedQuestions = Array.isArray(parsed?.suggestedQuestions)
      ? parsed.suggestedQuestions
          .map((q: any) => String(q || '').trim())
          .filter((q: string) => q.length > 3 && q.length <= 180)
          .slice(0, 3)
      : [];

    const matchedOpportunities = Array.isArray(parsed?.recommendedOpportunityIds)
      ? Array.from(new Set<string>(parsed.recommendedOpportunityIds.map((id: any) => String(id || '').trim())))
          .map((id: string) => opportunityById.get(id))
          .filter((o): o is VerifiedOpportunityCardServer => Boolean(o))
          .slice(0, 4)
      : [];

    const matchedCourses = Array.isArray(parsed?.recommendedCourseIds)
      ? Array.from(new Set<string>(parsed.recommendedCourseIds.map((id: any) => String(id || '').trim())))
          .map((id: string) => courseById.get(id))
          .filter((c): c is (typeof sanitizedCourses)[number] => Boolean(c))
          .slice(0, 4)
      : [];

    return res.json({
      reply,
      suggestedQuestions,
      language: activeLanguage,
      opportunities: matchedOpportunities,
      recommendedCourses: matchedCourses,
      liveOpportunitiesCount: verifiedOpportunities.length,
    });
  } catch (error: any) {
    console.error('Chat error:', error);
    return sendAiError(res, error, 'Failed to get AI mentor response. Please try again.');
  }
});

// 2b. AI Voice Assistant: Text-to-Speech (TTS) using Gemini 3.8 Flash Lite TTS
app.post('/api/ai/tts', async (req: Request, res: Response) => {
  try {
    const caller = await authenticateAiCaller(req);
    if (!caller) {
      return res.status(401).json({ error: 'Authentication required for voice synthesis.' });
    }
    const { text, language = 'English' } = req.body;
    if (!text || !String(text).trim()) {
      return res.status(400).json({ error: 'Text is required for TTS' });
    }
    if (!process.env.GEMINI_API_KEY) {
      return res.status(503).json({ error: 'GEMINI_API_KEY is not configured for voice synthesis.' });
    }

    const cleanText = String(text).slice(0, 400).replace(/[*#_`]/g, '');
    const activeLang = detectMentorLanguage(language, cleanText);
    const response = await withTimeout(
      ai.models.generateContent({
        model: 'gemini-3.8-flash-lite-tts',
        contents: [
          {
            role: 'user',
            parts: [
              {
                text: cleanText,
                speechMetadata: {
                  style:
                    activeLang === 'English'
                      ? 'Clear, friendly Indian career mentor'
                      : `Clear, warm native Indian ${activeLang} speaker`,
                },
              },
            ],
          },
        ],
        config: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: 'Kore' },
            },
          },
        },
      }),
      30000,
      'AI TTS'
    );

    const base64Audio = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
    if (!base64Audio) {
      return res.status(502).json({ error: 'Gemini TTS returned no audio data.' });
    }
    return res.json({ success: true, audioBase64: base64Audio, format: 'audio/wav' });
  } catch (err: any) {
    return sendAiError(res, err, 'Voice synthesis failed.');
  }
});

// 2c. AI Voice Assistant: Speech Transcription using Gemini 3.5 Transcribe
app.post('/api/ai/transcribe', async (req: Request, res: Response) => {
  try {
    const caller = await authenticateAiCaller(req);
    if (!caller) {
      return res.status(401).json({ error: 'Authentication required for audio transcription.' });
    }
    const { audioBase64, mimeType = 'audio/webm', language = 'English' } = req.body;
    if (!audioBase64) {
      return res.status(400).json({ error: 'Audio data is required' });
    }
    if (!process.env.GEMINI_API_KEY) {
      return res.status(503).json({ error: 'GEMINI_API_KEY is not configured for transcription.' });
    }

    const audioPart = {
      inlineData: {
        mimeType,
        data: audioBase64,
      },
    };

    const response = await withTimeout(
      ai.models.generateContent({
        model: 'gemini-3.5-transcribe',
        contents: {
          parts: [
            audioPart,
            {
              text: `Transcribe this spoken query accurately into text. The language may be ${language} (or English / Indian language). Return only the transcript text without quotation marks or notes.`,
            },
          ],
        },
      }),
      30000,
      'AI Transcribe'
    );

    return res.json({ success: true, text: response.text?.trim() || '' });
  } catch (err: any) {
    return sendAiError(res, err, 'Audio transcription failed.');
  }
});

// 3. AI Resume Review, Technical/Soft/Weak Skill Extraction & Selected Job Suitability Evaluation
app.post('/api/ai/resume-review', async (req: Request, res: Response) => {
  try {
    const caller = await authenticateAiCaller(req);
    if (!caller) {
      return res.status(401).json({ error: 'Authentication required for resume analysis.' });
    }
    const { resumeText, targetRole = 'Software Intern / Fresher', selectedJob = null } = req.body || {};
    if (!resumeText || !String(resumeText).trim()) {
      return res.status(400).json({ error: 'Resume text is required for review.' });
    }
    if (!process.env.GEMINI_API_KEY) {
      return res.status(503).json({ error: 'GEMINI_API_KEY is not configured on the server.' });
    }

    const cleanResume = String(resumeText).trim().slice(0, 20000);
    const cleanTargetRole = String(targetRole || 'Software Intern / Fresher').slice(0, 160);

    const selectedJobBlock =
      selectedJob && selectedJob.title
        ? `
SELECTED VERIFIED JOB / INTERNSHIP FOR SUITABILITY CHECK:
- Title: ${String(selectedJob.title).slice(0, 180)}
- Company: ${String(selectedJob.company || 'Not specified').slice(0, 140)}
- Location: ${String(selectedJob.location || 'Not specified').slice(0, 120)}
- Required Skills: ${(Array.isArray(selectedJob.requiredSkills) ? selectedJob.requiredSkills : []).slice(0, 25).join(', ') || 'Not listed'}
- Eligibility / Qualification: ${String(selectedJob.eligibility || selectedJob.qualification || 'Not listed').slice(0, 240)}
- Description: ${String(selectedJob.description || '').slice(0, 1800)}

You MUST populate the "jobSuitability" object accurately evaluating this candidate's resume specifically against this selected job.`
        : 'No specific job selected; set "jobSuitability" to null.';

    const prompt = `
Analyze this candidate's resume for the target role: "${cleanTargetRole}".
1. Accurately extract the candidate's real Education, Technical Skills, Soft Skills, Projects, and Experience directly from the resume text (NEVER invent items not present in the resume).
2. Identify weak or under-evidenced skills (skills mentioned without projects/proof or needing depth) and missing skills/keywords for the target role.
3. Evaluate ATS friendliness, clarity, impact metrics, action verbs, and give concrete improvement suggestions.
${selectedJobBlock}

Resume content:
${cleanResume}

Return a valid JSON object matching:
{
  "atsScore": number (0-100),
  "overallVerdict": string,
  "formattingScore": number (0-100),
  "contentScore": number (0-100),
  "strengths": string[] (3-4 points),
  "improvements": string[] (3-5 high-impact specific fixes),
  "technicalSkills": string[] (extracted technical skills from resume),
  "softSkills": string[] (extracted soft/communication/leadership skills from resume),
  "weakSkills": string[] (3-5 skills that are weak, surface-level, or missing proof in the resume),
  "missingKeywords": string[] (5-8 crucial missing skills/keywords for this target role),
  "rewrittenHeadline": string (a punchy 1-line professional title for their resume),
  "extractedProfile": {
    "education": string[],
    "skills": string[],
    "projects": [{ "title": string, "summary": string, "technologies": string[] }],
    "experience": string[]
  },
  "jobSuitability": null | {
    "verdict": "Suitable" | "Partially Suitable" | "Not Yet Suitable",
    "matchScore": number (0-100),
    "whySuitableOrNot": string (clear 2-3 sentence explanation citing resume evidence),
    "missingQualifications": string[],
    "skillsToImprove": string[]
  }
}
`;

    const response = await generateContentWithRetry(
      {
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          responseMimeType: 'application/json',
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      },
      45000,
      'Resume Review'
    );

    const result = cleanAndParseJSON(response.text || '{}');
    return res.json(result);
  } catch (error: any) {
    console.error('Resume review error:', error);
    return sendAiError(res, error, 'Failed to analyze resume.');
  }
});

// 3b. AI Resume Generator from Student Profile
app.post('/api/ai/resume-generate', async (req: Request, res: Response) => {
  try {
    const caller = await authenticateAiCaller(req);
    if (!caller) {
      return res.status(401).json({ error: 'Authentication required to generate a resume.' });
    }
    const { userProfile, targetRole = 'Software Intern' } = req.body;
    if (!process.env.GEMINI_API_KEY) {
      return res.status(503).json({ error: 'GEMINI_API_KEY is not configured on the server.' });
    }

    const prompt = `
You are a professional resume writer for Indian college students and freshers.
Generate an impressive, ATS-optimized, professional text resume based ONLY on this student's real profile details (do not fabricate fake companies or degrees):
Target Role: "${String(targetRole || 'Software Intern').slice(0, 160)}"
Name: ${String(userProfile?.name || 'Candidate').slice(0, 100)}
Email: ${String(userProfile?.email || 'Not provided').slice(0, 140)}
Phone: ${String(userProfile?.phone || 'Not provided').slice(0, 40)}
College: ${String(userProfile?.college || 'Not specified').slice(0, 160)}
Branch: ${String(userProfile?.branch || 'Not specified').slice(0, 120)}
CGPA: ${String(userProfile?.cgpa || 'Not specified').slice(0, 30)}
Graduation Year: ${String(userProfile?.graduationYear || 'Not specified').slice(0, 20)}
Skills: ${(Array.isArray(userProfile?.skills) ? userProfile.skills : []).slice(0, 35).join(', ') || 'None specified'}
Projects: ${(Array.isArray(userProfile?.projects) ? userProfile.projects : []).slice(0, 8).map((p: any) => `${p.title}: ${p.description} (Tech: ${(p.technologies || []).join(', ')})`).join('\n') || 'None specified'}
Location: ${String(userProfile?.location || 'India').slice(0, 120)}

Format with clean uppercase section headers:
- FULL NAME & CONTACT INFO
- PROFESSIONAL SUMMARY (2-3 sentences with high impact)
- TECHNICAL SKILLS (categorized into Languages, Frameworks, Tools, Core Concepts)
- PROJECTS (projects formatted with bullet points starting with strong action verbs)
- EDUCATION (Degree, College, CGPA, Years)
- CERTIFICATIONS & ACHIEVEMENTS

Return JSON:
{
  "resumeText": string,
  "headline": string,
  "atsTips": string[]
}
`;

    const response = await generateContentWithRetry(
      {
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          responseMimeType: 'application/json',
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      },
      45000,
      'Resume Generate'
    );
    const result = cleanAndParseJSON(response.text || '{}');
    return res.json(result);
  } catch (err: any) {
    return sendAiError(res, err, 'Failed to generate resume with Gemini AI.');
  }
});

// 3c. AI Resume Bullet Point Enhancer
app.post('/api/ai/resume-enhance', async (req: Request, res: Response) => {
  try {
    const caller = await authenticateAiCaller(req);
    if (!caller) {
      return res.status(401).json({ error: 'Authentication required to enhance resume bullets.' });
    }
    const { bulletPoint, targetRole = 'Software Intern' } = req.body;
    if (!bulletPoint) {
      return res.status(400).json({ error: 'bulletPoint is required' });
    }
    if (!process.env.GEMINI_API_KEY) {
      return res.status(503).json({ error: 'GEMINI_API_KEY is not configured on the server.' });
    }

    const prompt = `
You are an expert resume editor. Transform this weak or basic resume bullet point into 3 professional, high-impact variations using strong action verbs, the STAR method, and realistic measurable framing (use placeholders like [X%] if exact numbers are not provided rather than inventing fake metrics) for the role: "${String(targetRole).slice(0, 160)}".

Original bullet: "${String(bulletPoint).slice(0, 800)}"

Return JSON:
{
  "enhancedBullets": string[] (3 compelling options)
}
`;

    const response = await generateContentWithRetry(
      {
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          responseMimeType: 'application/json',
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      },
      45000,
      'Resume Enhance'
    );
    const result = cleanAndParseJSON(response.text || '{}');
    return res.json(result);
  } catch (err: any) {
    return sendAiError(res, err, 'Failed to enhance bullet point with Gemini AI.');
  }
});

// 4. AI Mock Interview Practice & Answer Evaluation (Supports Beginner/Intermediate/Advanced & Indian Languages)
app.post('/api/ai/mock-interview', async (req: Request, res: Response) => {
  try {
    const caller = await authenticateAiCaller(req);
    if (!caller) {
      return res.status(401).json({ error: 'Authentication required for mock interview evaluation.' });
    }
    const {
      role,
      question,
      answer,
      stage = 'technical',
      difficulty = 'Intermediate',
      language = 'English',
      userContext = {},
    } = req.body || {};
    if (!answer || !String(answer).trim()) {
      return res.status(400).json({ error: 'Answer is required for evaluation.' });
    }
    if (!process.env.GEMINI_API_KEY) {
      return res.status(503).json({ error: 'GEMINI_API_KEY is not configured on the server.' });
    }

    const activeLang = detectMentorLanguage(language, String(answer));
    const activeDifficulty =
      difficulty === 'Beginner' || difficulty === 'Advanced' ? difficulty : 'Intermediate';

    const prompt = `
You are an expert interviewer for Indian companies hiring freshers and interns for the role: "${String(role || 'Software Intern').slice(0, 160)}".
Interview Stage: "${String(stage).slice(0, 60)}"
Difficulty Level: "${activeDifficulty}" (calibrate depth, expectations, and follow-up question complexity strictly to ${activeDifficulty} level)
Candidate Skills Context: ${(Array.isArray(userContext?.skills) ? userContext.skills : []).slice(0, 20).join(', ') || 'Not specified'}
Candidate was asked: "${String(question || '').slice(0, 1000)}"
Candidate answered: "${String(answer).slice(0, 4000)}"

Evaluate their answer fairly, constructively, and encouragingly.
${MENTOR_LANGUAGE_PROMPTS[activeLang]}

Provide:
1. Score from 1 to 10 (and equivalent 10-100 scale) plus a 1-sentence scoreExplanation justifying the score.
2. Specific strengths (2-4 bullets) and weakAreas / improvements (2-4 specific gaps to fix).
3. Clear constructive feedback summarizing how to elevate the response.
4. A stronger exemplar answer using the STAR method (Situation, Task, Action, Result) or clean technical structure.
5. The next logical ${activeDifficulty}-level interview question to ask the candidate (do not repeat the previous question).

Return JSON:
{
  "score": number (1-10),
  "scoreOutOf100": number (10-100),
  "scoreExplanation": string,
  "feedback": string,
  "strengths": string[],
  "weakAreas": string[],
  "improvements": string[],
  "improvedAnswer": string,
  "nextQuestion": string
}
`;

    const response = await generateContentWithRetry(
      {
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          responseMimeType: 'application/json',
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      },
      45000,
      'Mock Interview'
    );

    const result = cleanAndParseJSON(response.text || '{}');
    if (!Array.isArray(result.weakAreas) && Array.isArray(result.improvements)) {
      result.weakAreas = result.improvements;
    } else if (!Array.isArray(result.improvements) && Array.isArray(result.weakAreas)) {
      result.improvements = result.weakAreas;
    }
    return res.json(result);
  } catch (error: any) {
    return sendAiError(res, error, 'Failed to evaluate interview answer with Gemini AI.');
  }
});

// 4b. AI Dynamic Interview Question Generator (Supports Difficulty Levels & Profile Personalization)
app.post('/api/ai/interview-question', async (req: Request, res: Response) => {
  try {
    const caller = await authenticateAiCaller(req);
    if (!caller) {
      return res.status(401).json({ error: 'Authentication required to generate interview questions.' });
    }
    const {
      role = 'Frontend Developer',
      stage = 'technical',
      difficulty = 'Intermediate',
      questionNumber = 1,
      language = 'English',
      userContext = {},
    } = req.body || {};
    if (!process.env.GEMINI_API_KEY) {
      return res.status(503).json({ error: 'GEMINI_API_KEY is not configured on the server.' });
    }

    const activeLang = detectMentorLanguage(language, '');
    const activeDifficulty =
      difficulty === 'Beginner' || difficulty === 'Advanced' ? difficulty : 'Intermediate';

    const prompt = `
Generate ONE authentic, realistic interview question for an Indian campus placement or internship hiring drive.
Target Role: "${String(role).slice(0, 160)}"
Stage: "${String(stage).slice(0, 60)}" (screening, technical, or behavioral)
Difficulty Level: "${activeDifficulty}" (Beginner = core fundamentals & simple examples; Intermediate = practical scenarios & trade-offs; Advanced = deep architecture, edge cases & optimization)
Candidate Skills: ${(Array.isArray(userContext?.skills) ? userContext.skills : []).slice(0, 15).join(', ') || 'General'}
Question Number in session: ${Number(questionNumber) || 1}
${MENTOR_LANGUAGE_PROMPTS[activeLang]}

Return JSON:
{
  "question": string,
  "stage": string,
  "difficulty": "${activeDifficulty}",
  "expectedKeyPoints": string[],
  "timeLimitSeconds": number (90 for Beginner/Intermediate, 120 for Advanced)
}
`;

    const response = await generateContentWithRetry(
      {
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          responseMimeType: 'application/json',
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      },
      45000,
      'Interview Question'
    );
    const result = cleanAndParseJSON(response.text || '{}');
    return res.json(result);
  } catch (err: any) {
    return sendAiError(res, err, 'Failed to generate interview question with Gemini AI.');
  }
});

// 5. AI Career Roadmap Generator
app.post('/api/ai/roadmap', async (req: Request, res: Response) => {
  try {
    const caller = await authenticateAiCaller(req);
    if (!caller) {
      return res.status(401).json({ error: 'Authentication required to generate a career roadmap.' });
    }
    const {
      careerGoal,
      currentLevel = 'Beginner',
      language = 'English',
      userContext = {},
      availableCourses = [],
    } = req.body || {};
    if (!careerGoal) {
      return res.status(400).json({ error: 'Career goal is required.' });
    }
    if (!process.env.GEMINI_API_KEY) {
      return res.status(503).json({ error: 'GEMINI_API_KEY is not configured on the server.' });
    }

    const activeLang = detectMentorLanguage(language, String(careerGoal));
    const courseTitles = (Array.isArray(availableCourses) ? availableCourses : [])
      .slice(0, 25)
      .map((c: any) => (typeof c === 'string' ? c : c?.title))
      .filter(Boolean)
      .join(', ');

    const prompt = `
Create a comprehensive, motivating step-by-step career learning roadmap for an Indian student aiming to become: "${String(careerGoal).slice(0, 180)}".
Current experience level: "${String(currentLevel).slice(0, 60)}".
Student Education/Branch: ${String(userContext?.branch || userContext?.education || 'Not specified').slice(0, 160)}
Existing Skills: ${(Array.isArray(userContext?.skills) ? userContext.skills : []).slice(0, 25).join(', ') || 'None specified yet'}
Available YuvaMitraa Platform Courses: ${courseTitles || 'General platform courses'}
${MENTOR_LANGUAGE_PROMPTS[activeLang]}

Return a valid JSON object matching:
{
  "title": string,
  "estimatedMonths": number,
  "summary": string,
  "targetStartingSalary": string (realistic Indian fresher/intern range e.g. "₹4 LPA - ₹7 LPA" or "₹15,000 - ₹30,000 / month internship"),
  "phases": [
    {
      "phaseNumber": number,
      "phaseName": string,
      "duration": string,
      "goal": string,
      "keySkills": string[],
      "recommendedProjects": string[],
      "milestoneQuizTopic": string
    }
  ],
  "topAdvice": string
}
`;

    const response = await generateContentWithRetry(
      {
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          responseMimeType: 'application/json',
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      },
      45000,
      'Career Roadmap'
    );

    const result = cleanAndParseJSON(response.text || '{}');
    return res.json(result);
  } catch (error: any) {
    return sendAiError(res, error, 'Failed to generate career roadmap with Gemini AI.');
  }
});

// 5b. AI Personalized Learning Plan Generator (Grounded in Real YuvaMitraa Courses & User Profile)
app.post('/api/ai/learning-plan', async (req: Request, res: Response) => {
  try {
    const caller = await authenticateAiCaller(req);
    if (!caller) {
      return res.status(401).json({ error: 'Authentication required to generate a learning plan.' });
    }
    const {
      targetSkillOrRole = 'Full Stack Developer',
      weeklyHours = 10,
      language = 'English',
      userSkills = [],
      availableCourses = [],
      userContext = {},
    } = req.body || {};
    if (!process.env.GEMINI_API_KEY) {
      return res.status(503).json({ error: 'GEMINI_API_KEY is not configured on the server.' });
    }

    const activeLang = detectMentorLanguage(language, String(targetSkillOrRole));
    const realCourseTitles = (Array.isArray(availableCourses) ? availableCourses : [])
      .slice(0, 30)
      .map((c: any) => (typeof c === 'string' ? c : c?.title))
      .filter(Boolean);

    const prompt = `
Create a personalized 4-week skill development and learning plan for an Indian student wanting to master: "${String(targetSkillOrRole).slice(0, 180)}".
Weekly time commitment: ${Number(weeklyHours) || 10} hours/week.
Existing skills: ${(Array.isArray(userSkills) ? userSkills : []).slice(0, 25).join(', ') || 'Beginner'}.
Student Education/Branch: ${String(userContext?.branch || userContext?.education || 'Not specified').slice(0, 160)}.
Career Goals: ${String(userContext?.careerGoals || 'Not specified').slice(0, 300)}.
REAL YUVAMITRAA COURSES CATALOG (pick recommendedYuvaCourses ONLY from this list if matching courses exist; if none closely match, leave recommendedYuvaCourses as an empty array rather than inventing fake course titles):
${realCourseTitles.join('\n') || 'None provided'}
${MENTOR_LANGUAGE_PROMPTS[activeLang]}

Return JSON:
{
  "planTitle": string,
  "weeklyCommitment": string,
  "weeks": [
    {
      "weekNumber": number,
      "focusArea": string,
      "learningObjectives": string[],
      "recommendedYuvaCourses": string[],
      "handsOnTask": string,
      "hoursEstimate": number
    }
  ],
  "capstoneProjectIdea": string,
  "successMetric": string
}
`;

    const response = await generateContentWithRetry(
      {
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          responseMimeType: 'application/json',
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      },
      45000,
      'Learning Plan'
    );
    const result = cleanAndParseJSON(response.text || '{}');
    return res.json(result);
  } catch (err: any) {
    return sendAiError(res, err, 'Failed to generate learning plan with Gemini AI.');
  }
});

// 6. Translation API endpoint using Gemini
app.post('/api/ai/translate', async (req: Request, res: Response) => {
  try {
    const caller = await authenticateAiCaller(req);
    if (!caller) {
      return res.status(401).json({ error: 'Authentication required for translation.' });
    }
    const { text, targetLanguage } = req.body;
    if (!text || !targetLanguage || targetLanguage === 'English') {
      return res.json({ translatedText: text });
    }
    if (!process.env.GEMINI_API_KEY) {
      return res.status(503).json({ error: 'GEMINI_API_KEY is not configured on the server.' });
    }

    const response = await generateContentWithRetry(
      {
        model: 'gemini-4-hydrogen',
        contents: `Translate the following text accurately and naturally into ${String(targetLanguage).slice(0, 40)}. Maintain any formatting and technical terms where appropriate.
Only return the translated string, without extra comments or quotation marks:

${String(text).slice(0, 5000)}`,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      },
      45000,
      'Translate'
    );

    return res.json({ translatedText: response.text?.trim() || text });
  } catch (err: any) {
    return sendAiError(res, err, 'Translation failed.');
  }
});

// =========================================================================
// STUDENT MODE – AI HACKATHON & PROJECT RECOMMENDATION ASSISTANT ROUTES
// =========================================================================

type StudentHackathonCategory =
  | 'AI/ML'
  | 'Cybersecurity'
  | 'Web Development'
  | 'IoT'
  | 'Robotics'
  | 'Data Science';

type StudentHackathonScope = 'College' | 'National' | 'International';

interface LiveHackathonItem {
  id: string;
  name: string;
  organizer: string;
  date: string;
  venue: string;
  prizeMoney: string;
  eligibility: string;
  registrationUrl: string;
  category: StudentHackathonCategory;
  scope: StudentHackathonScope;
  mode: 'Online' | 'Offline' | 'Hybrid';
  source: string;
  themes: string[];
}

const stripHtmlTagsSafe = (val: unknown): string =>
  String(val || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim();

function classifyHackathonCategory(text: string): StudentHackathonCategory {
  const lower = text.toLowerCase();
  if (/(cyber|security|infosec|ctf|privacy|blockchain security|cryptography|zero trust)/.test(lower)) {
    return 'Cybersecurity';
  }
  if (/(robot|drone|autonomous vehicle|mechatronics|ros\b|kinematics)/.test(lower)) {
    return 'Robotics';
  }
  if (/(iot|embedded|arduino|raspberry|sensor|hardware|edge device|smart home|smart city)/.test(lower)) {
    return 'IoT';
  }
  if (/(data science|analytics|big data|kaggle|sql|bi\b|forecasting|visualization|statistics)/.test(lower)) {
    return 'Data Science';
  }
  if (/(ai\b|artificial intelligence|machine learning|ml\b|llm|genai|deep learning|nlp|computer vision|agentic)/.test(lower)) {
    return 'AI/ML';
  }
  return 'Web Development';
}

function classifyHackathonScope(organizer: string, venue: string, name: string, source: string): StudentHackathonScope {
  const combined = `${organizer} ${venue} ${name}`.toLowerCase();
  if (/(university|college|institute|iit|nit|iiit|bits|vit|srm|campus|student chapter|ieee student|acm)/.test(combined)) {
    return 'College';
  }
  if (/(india|national|bharat|karnataka|bengaluru|bangalore|mumbai|delhi|hyderabad|chennai|pune|aicte|sih|smart india|nasscom)/.test(combined)) {
    return 'National';
  }
  if (source === 'Unstop') {
    return 'National';
  }
  return 'International';
}

function detectHackathonMode(venue: string): 'Online' | 'Offline' | 'Hybrid' {
  const v = venue.toLowerCase();
  if (v.includes('hybrid')) return 'Hybrid';
  if (v.includes('online') || v.includes('virtual') || v.includes('global') || v.includes('remote')) return 'Online';
  return 'Offline';
}

let hackathonLiveCache: { items: LiveHackathonItem[]; sourcesUsed: string[]; fetchedAt: number } | null = null;
const HACKATHON_CACHE_TTL_MS = 15 * 60 * 1000;

async function fetchWithAbortTimeout(url: string, init: RequestInit = {}, timeoutMs: number = 8500): Promise<globalThis.Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function fetchLiveDevpostHackathons(): Promise<LiveHackathonItem[]> {
  try {
    const res = await fetchWithAbortTimeout(
      'https://devpost.com/api/hackathons?status[]=upcoming&status[]=open&per_page=24&order_by=deadline',
      {
        headers: {
          Accept: 'application/json',
          'User-Agent': 'YuvaMitraa-StudentMode/1.0',
        },
      },
      8000
    );
    if (!res.ok) return [];
    const data: any = await res.json();
    const list = Array.isArray(data?.hackathons) ? data.hackathons : [];
    const items: LiveHackathonItem[] = [];

    for (const h of list) {
      const regUrl = sanitizeSafeExternalUrl(h?.url);
      const name = stripHtmlTagsSafe(h?.title);
      if (!name || !regUrl) continue;

      const organizer = stripHtmlTagsSafe(h?.organization_name) || 'Devpost Partner';
      const date = stripHtmlTagsSafe(h?.submission_period_dates) || 'Check official page';
      const venue = stripHtmlTagsSafe(h?.displayed_location?.location) || 'Online';
      const prizeMoney = stripHtmlTagsSafe(h?.prize_amount) || 'See official details';
      const themes = Array.isArray(h?.themes)
        ? h.themes.map((t: any) => stripHtmlTagsSafe(t?.name || t)).filter(Boolean).slice(0, 6)
        : [];
      const eligibility = h?.invite_only
        ? 'Invite-only — check eligibility on official page'
        : h?.open_state === 'open'
        ? 'Open for registration (check student/age rules on official page)'
        : 'Upcoming — open to eligible participants';

      const category = classifyHackathonCategory(`${name} ${themes.join(' ')} ${organizer}`);
      const scope = classifyHackathonScope(organizer, venue, name, 'Devpost');

      items.push({
        id: `devpost-${String(h?.id || name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40))}`,
        name,
        organizer,
        date,
        venue,
        prizeMoney,
        eligibility,
        registrationUrl: regUrl,
        category,
        scope,
        mode: detectHackathonMode(venue),
        source: 'Devpost Live',
        themes,
      });
    }
    return items;
  } catch (err: any) {
    console.warn('[StudentMode] Devpost live fetch skipped:', err?.message || err);
    return [];
  }
}

async function fetchLiveUnstopHackathons(): Promise<LiveHackathonItem[]> {
  try {
    const res = await fetchWithAbortTimeout(
      'https://unstop.com/api/public/competition/search-new?opportunity=hackathons&per_page=18&oppstatus=open',
      {
        headers: {
          Accept: 'application/json',
          'User-Agent': 'YuvaMitraa-StudentMode/1.0',
        },
      },
      8000
    );
    if (!res.ok) return [];
    const data: any = await res.json();
    const list = Array.isArray(data?.data?.data) ? data.data.data : [];
    const items: LiveHackathonItem[] = [];

    for (const h of list) {
      const seoUrl = String(h?.seo_url || h?.public_url || '').trim();
      const candidateUrl = seoUrl.startsWith('http')
        ? seoUrl
        : seoUrl
        ? `https://unstop.com/${seoUrl.replace(/^\/+/, '')}`
        : '';
      const regUrl = sanitizeSafeExternalUrl(candidateUrl);
      const name = stripHtmlTagsSafe(h?.title);
      if (!name || !regUrl) continue;

      const organizer = stripHtmlTagsSafe(h?.organisation?.name || h?.organisation_name) || 'Unstop Organizer';
      const startDate = h?.start_date ? String(h.start_date).slice(0, 10) : '';
      const endDate = h?.end_date ? String(h.end_date).slice(0, 10) : '';
      const date = startDate && endDate ? `${startDate} to ${endDate}` : endDate || startDate || 'Open Now';
      const city = stripHtmlTagsSafe(h?.city || h?.region || '');
      const venue = h?.region === 'online' || !city ? 'Online' : city;

      let prizeMoney = 'Check official page';
      if (Array.isArray(h?.prizes) && h.prizes.length > 0) {
        const cashPrizes = h.prizes
          .map((p: any) => Number(p?.cash || 0))
          .filter((n: number) => Number.isFinite(n) && n > 0);
        if (cashPrizes.length > 0) {
          const total = cashPrizes.reduce((a: number, b: number) => a + b, 0);
          const currency = h?.prizes[0]?.currency === 'USD' ? '$' : '₹';
          prizeMoney = `${currency}${total.toLocaleString('en-IN')}`;
        }
      }

      const filters = Array.isArray(h?.filters)
        ? h.filters.map((f: any) => stripHtmlTagsSafe(f?.name || f)).filter(Boolean)
        : [];
      const eligibility = filters.length > 0 ? filters.slice(0, 3).join(', ') : 'Engineering & College Students';
      const category = classifyHackathonCategory(`${name} ${filters.join(' ')} ${organizer}`);
      const scope = classifyHackathonScope(organizer, venue, name, 'Unstop');

      items.push({
        id: `unstop-${String(h?.id || name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40))}`,
        name,
        organizer,
        date,
        venue,
        prizeMoney,
        eligibility,
        registrationUrl: regUrl,
        category,
        scope,
        mode: detectHackathonMode(venue),
        source: 'Unstop Live',
        themes: filters.slice(0, 5),
      });
    }
    return items;
  } catch (err: any) {
    console.warn('[StudentMode] Unstop live fetch skipped:', err?.message || err);
    return [];
  }
}

async function searchGroundedWebHackathons(
  category: string,
  scope: string,
  searchQuery: string
): Promise<{ items: LiveHackathonItem[]; groundingSources: { title: string; uri: string }[] }> {
  if (!process.env.GEMINI_API_KEY) {
    return { items: [], groundingSources: [] };
  }

  const today = new Date().toISOString().slice(0, 10);
  const categoryClause = category && category !== 'All' ? `focused on ${category}` : 'across AI/ML, Cybersecurity, Web Development, IoT, Robotics, and Data Science';
  const scopeClause = scope && scope !== 'All' ? `${scope}-level` : 'college, national (India), and international';
  const queryClause = searchQuery ? `matching "${searchQuery}"` : '';

  const prompt = `Today is ${today}. Search the live web for REAL, currently open or upcoming ${scopeClause} engineering student hackathons ${categoryClause} ${queryClause}.
STRICT GROUNDING RULES:
- Return ONLY real hackathons verified from Google Search results returned in this turn.
- NEVER invent hackathon names, organizers, dates, prize amounts, or registration URLs.
- For each hackathon, include the exact verified official registration URL found in search results.
- Return ONLY a JSON array (no markdown fences or commentary outside JSON) of up to 8 objects with keys:
  name, organizer, date, venue, prizeMoney, eligibility, registrationUrl, category (one of: "AI/ML", "Cybersecurity", "Web Development", "IoT", "Robotics", "Data Science"), scope (one of: "College", "National", "International"), themes (string array).
- If no verified upcoming hackathons are found, return [].`;

  try {
    const response = await generateContentWithRetry(
      {
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          tools: [{ googleSearch: {} }],
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      },
      45000,
      'GroundedHackathons'
    );

    const rawChunks = (response as any)?.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
    const groundingSources: { title: string; uri: string }[] = [];
    const allowedGroundedHosts = new Set<string>();
    const allowedGroundedUrls = new Set<string>();

    for (const chunk of rawChunks) {
      const uri = sanitizeSafeExternalUrl(chunk?.web?.uri);
      const title = stripHtmlTagsSafe(chunk?.web?.title || uri);
      if (uri) {
        groundingSources.push({ title, uri });
        allowedGroundedUrls.add(uri);
        try {
          allowedGroundedHosts.add(new URL(uri).hostname.toLowerCase());
        } catch {
          // ignore
        }
      }
    }

    let parsed: any = [];
    try {
      parsed = cleanAndParseJSON(response.text || '[]');
    } catch {
      parsed = [];
    }
    const rawList = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.hackathons) ? parsed.hackathons : [];
    const validCategories = new Set<StudentHackathonCategory>([
      'AI/ML',
      'Cybersecurity',
      'Web Development',
      'IoT',
      'Robotics',
      'Data Science',
    ]);
    const validScopes = new Set<StudentHackathonScope>(['College', 'National', 'International']);

    const verifiedItems: LiveHackathonItem[] = [];
    for (const item of rawList) {
      const name = stripHtmlTagsSafe(item?.name);
      if (!name) continue;
      let regUrl = sanitizeSafeExternalUrl(item?.registrationUrl);

      // Verify URL against grounded web sources (or match by title/domain) so zero fabricated URLs slip through
      let isVerifiedGroundedUrl = false;
      if (regUrl) {
        try {
          const host = new URL(regUrl).hostname.toLowerCase();
          if (allowedGroundedUrls.has(regUrl) || allowedGroundedHosts.has(host)) {
            isVerifiedGroundedUrl = true;
          }
        } catch {
          regUrl = '';
        }
      }

      if (!isVerifiedGroundedUrl && groundingSources.length > 0) {
        const nameTokens = name.toLowerCase().split(/\s+/).filter(w => w.length > 3);
        const matchedSource = groundingSources.find(src => {
          const t = `${src.title} ${src.uri}`.toLowerCase();
          return nameTokens.some(tok => t.includes(tok));
        });
        if (matchedSource) {
          regUrl = matchedSource.uri;
          isVerifiedGroundedUrl = true;
        }
      }

      if (!isVerifiedGroundedUrl || !regUrl) continue;

      const organizer = stripHtmlTagsSafe(item?.organizer) || 'Official Organizer';
      const venue = stripHtmlTagsSafe(item?.venue) || 'Online';
      const rawCat = String(item?.category || '').trim() as StudentHackathonCategory;
      const cat = validCategories.has(rawCat) ? rawCat : classifyHackathonCategory(`${name} ${organizer}`);
      const rawScope = String(item?.scope || '').trim() as StudentHackathonScope;
      const sc = validScopes.has(rawScope) ? rawScope : classifyHackathonScope(organizer, venue, name, 'Web');

      verifiedItems.push({
        id: `web-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 42)}-${verifiedItems.length}`,
        name,
        organizer,
        date: stripHtmlTagsSafe(item?.date) || 'See official page',
        venue,
        prizeMoney: stripHtmlTagsSafe(item?.prizeMoney) || 'See official page',
        eligibility: stripHtmlTagsSafe(item?.eligibility) || 'Check official eligibility',
        registrationUrl: regUrl,
        category: cat,
        scope: sc,
        mode: detectHackathonMode(venue),
        source: 'Google Search Verified',
        themes: Array.isArray(item?.themes)
          ? item.themes.map((t: any) => stripHtmlTagsSafe(t)).filter(Boolean).slice(0, 5)
          : [cat],
      });
    }

    return { items: verifiedItems, groundingSources: groundingSources.slice(0, 10) };
  } catch (err: any) {
    console.warn('[StudentMode] Grounded web hackathon search error:', err?.message || err);
    return { items: [], groundingSources: [] };
  }
}

// 1. Live Verified Hackathon Discovery
app.post('/api/student-mode/hackathons', async (req: Request, res: Response) => {
  try {
    const caller = await authenticateAiCaller(req);
    if (!caller) {
      return res.status(401).json({ error: 'Please sign in to explore live hackathons.' });
    }

    const category = String(req.body?.category || 'All').trim().slice(0, 40);
    const scope = String(req.body?.scope || 'All').trim().slice(0, 30);
    const searchQuery = String(req.body?.searchQuery || '').trim().slice(0, 120);
    const forceRefresh = Boolean(req.body?.forceRefresh);
    const useLiveWebSearch = Boolean(req.body?.useLiveWebSearch);

    const now = Date.now();
    if (forceRefresh || !hackathonLiveCache || now - hackathonLiveCache.fetchedAt > HACKATHON_CACHE_TTL_MS) {
      const [devpostItems, unstopItems] = await Promise.all([
        fetchLiveDevpostHackathons(),
        fetchLiveUnstopHackathons(),
      ]);
      const combined: LiveHackathonItem[] = [];
      const seenKeys = new Set<string>();
      for (const item of [...unstopItems, ...devpostItems]) {
        const key = `${item.name.toLowerCase().slice(0, 40)}|${item.registrationUrl.toLowerCase()}`;
        if (seenKeys.has(key)) continue;
        seenKeys.add(key);
        combined.push(item);
      }
      const sourcesUsed: string[] = [];
      if (devpostItems.length > 0) sourcesUsed.push('Devpost Live API');
      if (unstopItems.length > 0) sourcesUsed.push('Unstop Live API');
      hackathonLiveCache = { items: combined, sourcesUsed, fetchedAt: now };
    }

    let pool = [...(hackathonLiveCache?.items || [])];
    const sourcesUsed = [...(hackathonLiveCache?.sourcesUsed || [])];
    let groundingSources: { title: string; uri: string }[] = [];

    const filterItems = (items: LiveHackathonItem[]) =>
      items.filter(item => {
        if (category && category !== 'All' && item.category !== category) return false;
        if (scope && scope !== 'All' && item.scope !== scope) return false;
        if (searchQuery) {
          const hay = `${item.name} ${item.organizer} ${item.venue} ${item.category} ${item.scope} ${item.eligibility} ${item.themes.join(' ')}`.toLowerCase();
          if (!hay.includes(searchQuery.toLowerCase())) return false;
        }
        return true;
      });

    let filtered = filterItems(pool);

    if (useLiveWebSearch || filtered.length < 3) {
      const grounded = await searchGroundedWebHackathons(category, scope, searchQuery);
      groundingSources = grounded.groundingSources;
      if (grounded.items.length > 0) {
        if (!sourcesUsed.includes('Google Search Grounding')) {
          sourcesUsed.push('Google Search Grounding');
        }
        const seen = new Set(pool.map(p => `${p.name.toLowerCase().slice(0, 40)}|${p.registrationUrl.toLowerCase()}`));
        for (const g of grounded.items) {
          const key = `${g.name.toLowerCase().slice(0, 40)}|${g.registrationUrl.toLowerCase()}`;
          if (!seen.has(key)) {
            seen.add(key);
            pool.unshift(g);
          }
        }
        filtered = filterItems(pool);
      }
    }

    const notice =
      filtered.length === 0
        ? 'No verified live hackathons matched this exact filter right now. Try broadening your filter, clicking Live Web Search, or checking official portals directly.'
        : undefined;

    return res.json({
      hackathons: filtered.slice(0, 24),
      sourcesUsed,
      groundingSources,
      fetchedAt: new Date(hackathonLiveCache?.fetchedAt || now).toISOString(),
      notice,
    });
  } catch (err: any) {
    console.error('[StudentMode] Hackathons error:', err);
    return res.status(500).json({ error: 'Unable to fetch live hackathon listings right now. Please try again.' });
  }
});

const STUDENT_PROJECT_IDEA_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    title: { type: Type.STRING },
    domain: { type: Type.STRING },
    difficulty: { type: Type.STRING },
    teamMode: { type: Type.STRING },
    problemStatement: { type: Type.STRING },
    abstract: { type: Type.STRING },
    proposedSolution: { type: Type.STRING },
    technologiesAndTools: { type: Type.ARRAY, items: { type: Type.STRING } },
    requiredSkills: { type: Type.ARRAY, items: { type: Type.STRING } },
    implementationSteps: { type: Type.ARRAY, items: { type: Type.STRING } },
    expectedResults: { type: Type.STRING },
    estimatedTime: { type: Type.STRING },
    realWorldApplications: { type: Type.ARRAY, items: { type: Type.STRING } },
    innovationAndUniqueness: { type: Type.STRING },
  },
  required: [
    'title',
    'domain',
    'difficulty',
    'teamMode',
    'problemStatement',
    'abstract',
    'proposedSolution',
    'technologiesAndTools',
    'requiredSkills',
    'implementationSteps',
    'expectedResults',
    'estimatedTime',
    'realWorldApplications',
    'innovationAndUniqueness',
  ],
};

// 2. Personalized AI Project Recommendation (5 tailored projects with all 11 fields)
app.post('/api/student-mode/recommend-projects', async (req: Request, res: Response) => {
  try {
    const caller = await authenticateAiCaller(req);
    if (!caller) {
      return res.status(401).json({ error: 'Authentication required for AI project recommendations.' });
    }
    if (!process.env.GEMINI_API_KEY) {
      return res.status(503).json({ error: 'GEMINI_API_KEY is not configured on the server.' });
    }

    const branch = String(req.body?.branch || 'Computer Science & Engineering').trim().slice(0, 120);
    const semester = String(req.body?.semester || '5th Semester').trim().slice(0, 40);
    const programmingKnowledge = String(req.body?.programmingKnowledge || 'Intermediate').trim().slice(0, 120);
    const technicalSkills = Array.isArray(req.body?.technicalSkills)
      ? req.body.technicalSkills.map((s: any) => String(s || '').trim()).filter(Boolean).slice(0, 20)
      : String(req.body?.technicalSkills || '')
          .split(',')
          .map(s => s.trim())
          .filter(Boolean)
          .slice(0, 20);
    const interestedDomain = String(req.body?.interestedDomain || 'AI & Machine Learning').trim().slice(0, 120);
    const rawDiff = String(req.body?.difficultyLevel || 'Intermediate').trim();
    const difficultyLevel = ['Beginner', 'Intermediate', 'Advanced'].includes(rawDiff) ? rawDiff : 'Intermediate';
    const rawTeam = String(req.body?.teamMode || 'Team').trim();
    const teamMode = rawTeam === 'Individual' ? 'Individual' : 'Team';
    const previousTitles = Array.isArray(req.body?.previousTitles)
      ? req.body.previousTitles.map((t: any) => String(t || '').trim()).filter(Boolean).slice(0, 25)
      : [];

    const prompt = `You are a senior engineering mentor advising a university engineering student on competition-ready mini-projects, capstone projects, and hackathon builds.

STUDENT PROFILE:
- Engineering Branch: ${branch}
- Semester: ${semester}
- Programming Knowledge: ${programmingKnowledge}
- Current Technical Skills: ${technicalSkills.length > 0 ? technicalSkills.join(', ') : 'Foundational programming'}
- Interested Domain: ${interestedDomain}
- Target Difficulty Level: ${difficultyLevel}
- Project Format: ${teamMode} project

${previousTitles.length > 0 ? `DO NOT REPEAT OR CLOSELY REPHRASE ANY OF THESE PREVIOUSLY SHOWN PROJECTS:\n- ${previousTitles.join('\n- ')}\n` : ''}

INSTRUCTIONS:
- Recommend EXACTLY 5 distinct, practical, innovative engineering projects tailored specifically to this student's branch, semester, skills, domain, difficulty level, and ${teamMode} scope.
- Avoid overused cliché projects (no basic to-do app, no generic weather app, no basic movie recommender, no plain attendance QR app, no Titanic/Iris dataset demo).
- Make every project realistic to build with concrete open-source tools, datasets, or affordable hardware where appropriate.
- Every project must fill ALL 11 fields thoroughly:
  1. title (crisp, distinctive project name)
  2. problemStatement (specific real-world pain point)
  3. abstract (concise 3-4 sentence technical abstract suitable for a college synopsis)
  4. proposedSolution (clear engineering architecture & approach)
  5. technologiesAndTools (5-8 concrete frameworks, libraries, databases, or hardware)
  6. requiredSkills (4-7 specific skills the student will use or develop)
  7. implementationSteps (5-7 ordered, actionable build steps)
  8. expectedResults (measurable prototype outcomes and evaluation metrics)
  9. estimatedTime (realistic timeframe, e.g., "4 weeks (35-45 hours)" or "6 weeks (team of 3)")
  10. realWorldApplications (3-4 concrete deployment scenarios)
  11. innovationAndUniqueness (what differentiates this from standard college projects)
- Set "difficulty" to "${difficultyLevel}" and "teamMode" to "${teamMode}".`;

    const response = await generateContentWithRetry(
      {
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              projects: {
                type: Type.ARRAY,
                items: STUDENT_PROJECT_IDEA_SCHEMA,
              },
            },
            required: ['projects'],
          },
        },
      },
      55000,
      'RecommendProjects'
    );

    const parsed = cleanAndParseJSON(response.text || '{}');
    const projects = (Array.isArray(parsed?.projects) ? parsed.projects : []).slice(0, 5).map((p: any, idx: number) => ({
      id: `proj-${Date.now()}-${idx}`,
      title: String(p?.title || '').trim(),
      domain: String(p?.domain || interestedDomain).trim(),
      difficulty: (['Beginner', 'Intermediate', 'Advanced'].includes(p?.difficulty) ? p.difficulty : difficultyLevel),
      teamMode: p?.teamMode === 'Individual' ? 'Individual' : teamMode,
      problemStatement: String(p?.problemStatement || '').trim(),
      abstract: String(p?.abstract || '').trim(),
      proposedSolution: String(p?.proposedSolution || '').trim(),
      technologiesAndTools: Array.isArray(p?.technologiesAndTools) ? p.technologiesAndTools.map(String).filter(Boolean).slice(0, 12) : [],
      requiredSkills: Array.isArray(p?.requiredSkills) ? p.requiredSkills.map(String).filter(Boolean).slice(0, 10) : [],
      implementationSteps: Array.isArray(p?.implementationSteps) ? p.implementationSteps.map(String).filter(Boolean).slice(0, 10) : [],
      expectedResults: String(p?.expectedResults || '').trim(),
      estimatedTime: String(p?.estimatedTime || '4-6 weeks').trim(),
      realWorldApplications: Array.isArray(p?.realWorldApplications) ? p.realWorldApplications.map(String).filter(Boolean).slice(0, 6) : [],
      innovationAndUniqueness: String(p?.innovationAndUniqueness || '').trim(),
      source: 'recommendation',
    })).filter((p: any) => p.title.length > 0);

    if (projects.length === 0) {
      return res.status(502).json({ error: 'Could not generate project recommendations. Please try again.' });
    }

    return res.json({ projects });
  } catch (err: any) {
    console.error('[StudentMode] Recommend projects error:', err);
    return sendAiError(res, err, 'Failed to generate personalized project recommendations.');
  }
});

// 3. Innovative Project Idea Generator (8 domains, anti-cliché, non-repeating)
app.post('/api/student-mode/innovative-ideas', async (req: Request, res: Response) => {
  try {
    const caller = await authenticateAiCaller(req);
    if (!caller) {
      return res.status(401).json({ error: 'Authentication required to generate innovative project ideas.' });
    }
    if (!process.env.GEMINI_API_KEY) {
      return res.status(503).json({ error: 'GEMINI_API_KEY is not configured on the server.' });
    }

    const allowedDomains = [
      'AI & Machine Learning',
      'Cybersecurity',
      'Healthcare',
      'Agriculture',
      'Smart Cities',
      'Environmental Protection',
      'Education',
      'IoT & Robotics',
    ];
    const rawDomain = String(req.body?.domain || 'AI & Machine Learning').trim();
    const domain = allowedDomains.includes(rawDomain) ? rawDomain : 'AI & Machine Learning';
    const customFocus = String(req.body?.customFocus || '').trim().slice(0, 200);
    const rawDiff = String(req.body?.difficultyLevel || 'Intermediate').trim();
    const difficultyLevel = ['Beginner', 'Intermediate', 'Advanced'].includes(rawDiff) ? rawDiff : 'Intermediate';
    const teamMode = req.body?.teamMode === 'Individual' ? 'Individual' : 'Team';
    const excludeTitles = Array.isArray(req.body?.excludeTitles)
      ? req.body.excludeTitles.map((t: any) => String(t || '').trim()).filter(Boolean).slice(0, 30)
      : [];

    const prompt = `You are a hackathon judge and engineering innovation mentor generating standout, buildable project ideas for engineering students.

DOMAIN: ${domain}
DIFFICULTY LEVEL: ${difficultyLevel}
FORMAT: ${teamMode}
${customFocus ? `SPECIFIC THEME OR CONSTRAINT: ${customFocus}` : ''}

STRICT ORIGINALITY RULES:
- Generate 4 genuinely fresh, high-impact, practical ideas that win national hackathons and impress university project panels.
- STRICTLY AVOID common, repetitive student clichés (e.g., generic disease prediction on Kaggle CSV, basic plant leaf classifier, basic smart dustbin, generic traffic light simulator, basic password strength meter, generic LMS/quiz app, generic chatbot wrapper, basic weather station, basic home light automation).
- Focus on real, under-served engineering bottlenecks (e.g., offline-first edge diagnostics, verifiable supply-chain/privacy tools, low-cost vernacular accessibility, real-time anomaly mitigation, energy-aware micro-grid/campus optimization, human-in-the-loop safety).
${excludeTitles.length > 0 ? `- NEVER repeat or closely duplicate these already-generated ideas:\n  * ${excludeTitles.join('\n  * ')}` : ''}
- Return all 11 complete engineering fields for each idea. Set "domain" to "${domain}", "difficulty" to "${difficultyLevel}", and "teamMode" to "${teamMode}".`;

    const response = await generateContentWithRetry(
      {
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              ideas: {
                type: Type.ARRAY,
                items: STUDENT_PROJECT_IDEA_SCHEMA,
              },
            },
            required: ['ideas'],
          },
        },
      },
      55000,
      'InnovativeIdeas'
    );

    const parsed = cleanAndParseJSON(response.text || '{}');
    const ideas = (Array.isArray(parsed?.ideas) ? parsed.ideas : []).slice(0, 5).map((p: any, idx: number) => ({
      id: `idea-${Date.now()}-${idx}`,
      title: String(p?.title || '').trim(),
      domain,
      difficulty: (['Beginner', 'Intermediate', 'Advanced'].includes(p?.difficulty) ? p.difficulty : difficultyLevel),
      teamMode: p?.teamMode === 'Individual' ? 'Individual' : teamMode,
      problemStatement: String(p?.problemStatement || '').trim(),
      abstract: String(p?.abstract || '').trim(),
      proposedSolution: String(p?.proposedSolution || '').trim(),
      technologiesAndTools: Array.isArray(p?.technologiesAndTools) ? p.technologiesAndTools.map(String).filter(Boolean).slice(0, 12) : [],
      requiredSkills: Array.isArray(p?.requiredSkills) ? p.requiredSkills.map(String).filter(Boolean).slice(0, 10) : [],
      implementationSteps: Array.isArray(p?.implementationSteps) ? p.implementationSteps.map(String).filter(Boolean).slice(0, 10) : [],
      expectedResults: String(p?.expectedResults || '').trim(),
      estimatedTime: String(p?.estimatedTime || '4-6 weeks').trim(),
      realWorldApplications: Array.isArray(p?.realWorldApplications) ? p.realWorldApplications.map(String).filter(Boolean).slice(0, 6) : [],
      innovationAndUniqueness: String(p?.innovationAndUniqueness || '').trim(),
      source: 'innovative-generator',
    })).filter((p: any) => p.title.length > 0);

    if (ideas.length === 0) {
      return res.status(502).json({ error: 'Could not generate innovative project ideas. Please try again.' });
    }

    return res.json({ ideas });
  } catch (err: any) {
    console.error('[StudentMode] Innovative ideas error:', err);
    return sendAiError(res, err, 'Failed to generate innovative project ideas.');
  }
});

// 4. Interactive AI Project Guide Chatbot
app.post('/api/student-mode/project-guide', async (req: Request, res: Response) => {
  try {
    const caller = await authenticateAiCaller(req);
    if (!caller) {
      return res.status(401).json({ error: 'Authentication required to chat with AI Project Guide.' });
    }
    if (!process.env.GEMINI_API_KEY) {
      return res.status(503).json({ error: 'GEMINI_API_KEY is not configured on the server.' });
    }

    const message = String(req.body?.message || '').trim().slice(0, 3000);
    if (!message) {
      return res.status(400).json({ error: 'Please enter a question for the AI Project Guide.' });
    }

    const topic = String(req.body?.topic || 'Project Selection').trim().slice(0, 60);
    const selectedProject = req.body?.selectedProject && typeof req.body.selectedProject === 'object'
      ? {
          title: String(req.body.selectedProject.title || '').slice(0, 160),
          domain: String(req.body.selectedProject.domain || '').slice(0, 80),
          problemStatement: String(req.body.selectedProject.problemStatement || '').slice(0, 600),
          proposedSolution: String(req.body.selectedProject.proposedSolution || '').slice(0, 600),
          technologiesAndTools: Array.isArray(req.body.selectedProject.technologiesAndTools)
            ? req.body.selectedProject.technologiesAndTools.map(String).slice(0, 12)
            : [],
        }
      : null;

    const studentContext = req.body?.studentContext && typeof req.body.studentContext === 'object'
      ? {
          name: String(req.body.studentContext.name || '').slice(0, 80),
          branch: String(req.body.studentContext.branch || '').slice(0, 100),
          semester: String(req.body.studentContext.semester || '').slice(0, 40),
          skills: Array.isArray(req.body.studentContext.skills)
            ? req.body.studentContext.skills.map(String).slice(0, 20)
            : [],
        }
      : null;

    const history = Array.isArray(req.body?.history)
      ? req.body.history
          .slice(-14)
          .map((m: any) => ({
            role: m?.sender === 'user' || m?.role === 'user' ? 'user' : 'model',
            text: String(m?.text || '').trim().slice(0, 1800),
          }))
          .filter((m: any) => m.text.length > 0)
      : [];

    const systemInstruction = `You are the YuvaMitraa Student Mode AI Project Guide — a supportive, practical, beginner-friendly engineering project mentor for college students preparing mini-projects, capstones, and hackathons.

ACTIVE FOCUS AREA: ${topic}
${studentContext ? `STUDENT CONTEXT: Name: ${studentContext.name || 'Student'}, Branch: ${studentContext.branch || 'Engineering'}, Semester: ${studentContext.semester || 'College'}, Skills: ${studentContext.skills.join(', ') || 'Not specified'}` : ''}
${selectedProject?.title ? `ACTIVE PROJECT CONTEXT:
- Title: ${selectedProject.title}
- Domain: ${selectedProject.domain}
- Problem: ${selectedProject.problemStatement}
- Solution: ${selectedProject.proposedSolution}
- Tech Stack: ${selectedProject.technologiesAndTools.join(', ')}` : 'No specific project selected yet (help the student pick or design one if they ask).'}

RESPONSE STYLE & QUALITY RULES:
- Give simple, beginner-friendly, step-by-step explanations without intimidating jargon.
- Structure replies cleanly with Markdown headings (## / ###), bullet points, numbered steps, and fenced code blocks.
- When asked for Architecture Diagrams or Database Design, include a clean ASCII diagram or schema table inside a fenced code block so the student can copy or redraw it immediately.
- When asked for Coding or Debugging help, explain the root cause simply and show clean, working, well-commented code.
- When asked for Project Documentation, PPT preparation, or Hackathon Presentation, provide slide-by-slide outlines, viva/judge Q&A tips, and demo checklists.
- Use conversation history to answer follow-ups naturally without repeating previous paragraphs.
- Return valid JSON with "reply" (Markdown string) and "suggestedQuestions" (array of 3 concise, relevant next questions the student can click).`;

    const contents: any[] = [
      ...history.map((h: any) => ({ role: h.role, parts: [{ text: h.text }] })),
      { role: 'user', parts: [{ text: message }] },
    ];

    const response = await generateContentWithRetry(
      {
        model: 'gemini-4-hydrogen',
        contents,
        config: {
          systemInstruction,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              reply: { type: Type.STRING },
              suggestedQuestions: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
            },
            required: ['reply', 'suggestedQuestions'],
          },
        },
      },
      55000,
      'ProjectGuideChat'
    );

    const parsed = cleanAndParseJSON(response.text || '{}');
    const reply = String(parsed?.reply || '').trim();
    if (!reply) {
      return res.status(502).json({ error: 'AI Project Guide returned an empty response. Please try again.' });
    }
    const suggestedQuestions = Array.isArray(parsed?.suggestedQuestions)
      ? parsed.suggestedQuestions.map((q: any) => String(q || '').trim()).filter((q: string) => q.length > 3).slice(0, 3)
      : [];

    return res.json({ reply, suggestedQuestions });
  } catch (err: any) {
    console.error('[StudentMode] Project guide error:', err);
    return sendAiError(res, err, 'Failed to get response from AI Project Guide.');
  }
});

// 5. Adaptive Project Learning Roadmap Generator
app.post('/api/student-mode/project-roadmap', async (req: Request, res: Response) => {
  try {
    const caller = await authenticateAiCaller(req);
    if (!caller) {
      return res.status(401).json({ error: 'Authentication required to generate a project learning roadmap.' });
    }
    if (!process.env.GEMINI_API_KEY) {
      return res.status(503).json({ error: 'GEMINI_API_KEY is not configured on the server.' });
    }

    const projectTitle = String(req.body?.projectTitle || '').trim().slice(0, 180);
    if (!projectTitle) {
      return res.status(400).json({ error: 'Please select or enter a project title to generate a roadmap.' });
    }

    const domain = String(req.body?.domain || 'Engineering').trim().slice(0, 100);
    const rawDiff = String(req.body?.difficulty || 'Intermediate').trim();
    const complexity = ['Beginner', 'Intermediate', 'Advanced'].includes(rawDiff) ? rawDiff : 'Intermediate';
    const teamMode = req.body?.teamMode === 'Individual' ? 'Individual' : 'Team';
    const technologiesAndTools = Array.isArray(req.body?.technologiesAndTools)
      ? req.body.technologiesAndTools.map(String).filter(Boolean).slice(0, 15)
      : [];
    const problemStatement = String(req.body?.problemStatement || '').trim().slice(0, 600);
    const proposedSolution = String(req.body?.proposedSolution || '').trim().slice(0, 600);

    const recommendedWeeks = complexity === 'Beginner' ? 4 : complexity === 'Intermediate' ? 6 : 8;

    const prompt = `Create a practical, step-by-step student build and learning roadmap for the following engineering project:
- Project Title: ${projectTitle}
- Domain: ${domain}
- Complexity: ${complexity}
- Team Mode: ${teamMode}
- Technologies & Tools: ${technologiesAndTools.length > 0 ? technologiesAndTools.join(', ') : 'Choose the most beginner-friendly modern stack'}
${problemStatement ? `- Problem Statement: ${problemStatement}` : ''}
${proposedSolution ? `- Proposed Solution: ${proposedSolution}` : ''}

SCHEDULE STRUCTURE:
- Generate EXACTLY ${recommendedWeeks} weeks adapted to ${complexity} complexity.
- Always follow the 4 clear engineering phases across the schedule:
  * Phase 1 (Start): Learn Required Technologies & Setup
  * Phase 2: System Design, Architecture & Planning
  * Phase 3: Core Development & Integration
  * Phase 4 (Final Week): Testing, Documentation & Final Presentation / Hackathon Demo
- For Beginner (4 weeks): Week 1 = Learn Required Technologies, Week 2 = Design & Planning, Week 3 = Development, Week 4 = Testing & Final Presentation.
- For Intermediate (6 weeks) or Advanced (8 weeks): Expand Phase 2 and Phase 3 across middle weeks so every week has a focused, achievable goal.
- Each week MUST contain:
  * weekNumber (1..${recommendedWeeks})
  * phase (short phase label)
  * title (clear weekly goal)
  * summary (1-2 beginner-friendly sentences)
  * resources (2-4 free official docs, tutorials, or practice topics — NO invented URLs, just clean resource names/topics)
  * tasks (3-4 concrete, checkable tasks with unique id like "w1-t1", concise title, realistic estimatedHours integer, and tangible deliverable).`;

    const response = await generateContentWithRetry(
      {
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              projectTitle: { type: Type.STRING },
              totalWeeks: { type: Type.INTEGER },
              complexity: { type: Type.STRING },
              overview: { type: Type.STRING },
              milestones: { type: Type.ARRAY, items: { type: Type.STRING } },
              weeks: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    weekNumber: { type: Type.INTEGER },
                    phase: { type: Type.STRING },
                    title: { type: Type.STRING },
                    summary: { type: Type.STRING },
                    resources: { type: Type.ARRAY, items: { type: Type.STRING } },
                    tasks: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          id: { type: Type.STRING },
                          title: { type: Type.STRING },
                          estimatedHours: { type: Type.INTEGER },
                          deliverable: { type: Type.STRING },
                        },
                        required: ['id', 'title', 'estimatedHours', 'deliverable'],
                      },
                    },
                  },
                  required: ['weekNumber', 'phase', 'title', 'summary', 'resources', 'tasks'],
                },
              },
            },
            required: ['projectTitle', 'totalWeeks', 'complexity', 'overview', 'milestones', 'weeks'],
          },
        },
      },
      55000,
      'ProjectRoadmap'
    );

    const parsed = cleanAndParseJSON(response.text || '{}');
    const weeks = (Array.isArray(parsed?.weeks) ? parsed.weeks : []).map((w: any, wIdx: number) => ({
      weekNumber: Number(w?.weekNumber) || wIdx + 1,
      phase: String(w?.phase || `Phase ${wIdx + 1}`).trim(),
      title: String(w?.title || `Week ${wIdx + 1}`).trim(),
      summary: String(w?.summary || '').trim(),
      resources: Array.isArray(w?.resources) ? w.resources.map(String).filter(Boolean).slice(0, 6) : [],
      tasks: (Array.isArray(w?.tasks) ? w.tasks : []).slice(0, 6).map((t: any, tIdx: number) => ({
        id: String(t?.id || `w${wIdx + 1}-t${tIdx + 1}`).replace(/[^a-zA-Z0-9_-]/g, ''),
        title: String(t?.title || '').trim(),
        estimatedHours: Math.max(1, Math.min(40, Number(t?.estimatedHours) || 4)),
        deliverable: String(t?.deliverable || '').trim(),
      })).filter((t: any) => t.title.length > 0),
    }));

    if (weeks.length === 0) {
      return res.status(502).json({ error: 'Could not generate a project roadmap. Please try again.' });
    }

    return res.json({
      projectTitle: String(parsed?.projectTitle || projectTitle).trim(),
      totalWeeks: weeks.length,
      complexity,
      overview: String(parsed?.overview || '').trim(),
      milestones: Array.isArray(parsed?.milestones) ? parsed.milestones.map(String).filter(Boolean).slice(0, 6) : [],
      weeks,
      generatedAt: new Date().toISOString(),
    });
  } catch (err: any) {
    console.error('[StudentMode] Project roadmap error:', err);
    return sendAiError(res, err, 'Failed to generate project learning roadmap.');
  }
});

// ============================================================================
// AI-POWERED PERSONALIZED CAREER GUIDANCE ENDPOINTS
// ============================================================================

interface VerifiedOfficialPortal {
  id: string;
  title: string;
  provider: string;
  url: string;
  topics: string[];
  level: string;
}

const VERIFIED_OFFICIAL_LEARNING_PORTALS: VerifiedOfficialPortal[] = [
  {
    id: 'portal-swayam',
    title: 'SWAYAM National MOOC Courses (Govt. of India)',
    provider: 'Ministry of Education, Govt. of India',
    url: 'https://swayam.gov.in/',
    topics: ['computer science', 'engineering', 'management', 'finance', 'accounting', 'economics', 'data science', 'ai', 'soft skills', 'communication', 'commerce', 'electrical', 'mechanical'],
    level: 'Beginner to Advanced',
  },
  {
    id: 'portal-nptel',
    title: 'NPTEL IIT & IISc Certification Courses',
    provider: 'IITs & IISc (NPTEL)',
    url: 'https://nptel.ac.in/',
    topics: ['algorithms', 'dsa', 'data structures', 'python', 'java', 'machine learning', 'deep learning', 'dbms', 'operating systems', 'computer networks', 'embedded', 'iot', 'robotics', 'cloud', 'cybersecurity'],
    level: 'Intermediate to Advanced',
  },
  {
    id: 'portal-skill-india',
    title: 'Skill India Digital Hub Free Courses',
    provider: 'NSDC — Ministry of Skill Development',
    url: 'https://www.skillindiadigital.gov.in/',
    topics: ['digital marketing', 'excel', 'tally', 'gst', 'communication', 'customer support', 'operations', 'retail', 'office', 'business', 'career readiness'],
    level: 'Beginner to Intermediate',
  },
  {
    id: 'portal-mdn',
    title: 'MDN Web Docs — Structured Web Development Curriculum',
    provider: 'Mozilla Developer Network',
    url: 'https://developer.mozilla.org/en-US/curriculum/',
    topics: ['html', 'css', 'javascript', 'web development', 'frontend', 'accessibility', 'rest api', 'http', 'browser'],
    level: 'Beginner to Intermediate',
  },
  {
    id: 'portal-react',
    title: 'React Official Interactive Documentation',
    provider: 'React Team (Meta Open Source)',
    url: 'https://react.dev/learn',
    topics: ['react', 'frontend', 'jsx', 'hooks', 'state management', 'ui components', 'spa'],
    level: 'Beginner to Intermediate',
  },
  {
    id: 'portal-typescript',
    title: 'TypeScript Official Handbook',
    provider: 'Microsoft TypeScript',
    url: 'https://www.typescriptlang.org/docs/handbook/intro.html',
    topics: ['typescript', 'javascript', 'static typing', 'frontend', 'backend', 'node'],
    level: 'Intermediate',
  },
  {
    id: 'portal-python',
    title: 'Official Python 3 Tutorial & Standard Library',
    provider: 'Python Software Foundation',
    url: 'https://docs.python.org/3/tutorial/',
    topics: ['python', 'scripting', 'automation', 'backend', 'data analysis', 'ai', 'ml'],
    level: 'Beginner to Intermediate',
  },
  {
    id: 'portal-freecodecamp',
    title: 'freeCodeCamp Open Curriculum & Projects',
    provider: 'freeCodeCamp.org',
    url: 'https://www.freecodecamp.org/learn/',
    topics: ['web development', 'javascript', 'node', 'express', 'mongodb', 'apis', 'python', 'data analysis', 'information security', 'responsive design'],
    level: 'Beginner to Intermediate',
  },
  {
    id: 'portal-kaggle',
    title: 'Kaggle Learn — Practical Data Science & ML Micro-Courses',
    provider: 'Kaggle',
    url: 'https://www.kaggle.com/learn',
    topics: ['machine learning', 'data science', 'pandas', 'sql', 'data visualization', 'deep learning', 'feature engineering', 'nlp', 'ai'],
    level: 'Beginner to Intermediate',
  },
  {
    id: 'portal-sqlbolt',
    title: 'SQLBolt Interactive SQL Lessons',
    provider: 'SQLBolt',
    url: 'https://sqlbolt.com/',
    topics: ['sql', 'database', 'postgresql', 'mysql', 'dbms', 'data analytics', 'backend'],
    level: 'Beginner',
  },
  {
    id: 'portal-git',
    title: 'Pro Git Official Book & Reference',
    provider: 'Git Project',
    url: 'https://git-scm.com/doc',
    topics: ['git', 'github', 'version control', 'collaboration', 'devops', 'software engineering'],
    level: 'Beginner',
  },
  {
    id: 'portal-docker',
    title: 'Docker Official Get Started Guide',
    provider: 'Docker Docs',
    url: 'https://docs.docker.com/get-started/',
    topics: ['docker', 'containers', 'devops', 'cloud', 'deployment', 'backend', 'ci/cd'],
    level: 'Intermediate',
  },
  {
    id: 'portal-owasp',
    title: 'OWASP Top 10 & Application Security Guides',
    provider: 'OWASP Foundation',
    url: 'https://owasp.org/www-project-top-ten/',
    topics: ['cybersecurity', 'security', 'web security', 'penetration testing', 'networking', 'ethical hacking'],
    level: 'Intermediate',
  },
  {
    id: 'portal-figma',
    title: 'Figma Official Design & Prototyping Tutorials',
    provider: 'Figma Learn',
    url: 'https://help.figma.com/hc/en-us/categories/360002051613',
    topics: ['figma', 'ui/ux', 'product design', 'wireframing', 'prototyping', 'design systems', 'user research'],
    level: 'Beginner to Intermediate',
  },
  {
    id: 'portal-android',
    title: 'Android Developers Official Kotlin & Compose Courses',
    provider: 'Google Android Developers',
    url: 'https://developer.android.com/courses',
    topics: ['android', 'kotlin', 'mobile development', 'jetpack compose', 'app development'],
    level: 'Beginner to Intermediate',
  },
];

function sanitizeCareerGuidanceProfileInput(raw: any) {
  const cleanStr = (val: unknown, max: number) => String(val || '').trim().slice(0, max);
  const cleanArr = (val: unknown, maxItems: number, maxLen: number) =>
    Array.isArray(val)
      ? val.map((item) => String(item || '').trim().slice(0, maxLen)).filter(Boolean).slice(0, maxItems)
      : [];
  const projects = Array.isArray(raw?.projects)
    ? raw.projects
        .slice(0, 10)
        .map((p: any) => ({
          title: cleanStr(p?.title, 120),
          description: cleanStr(p?.description, 260),
          technologies: cleanArr(p?.technologies, 8, 50),
        }))
        .filter((p: any) => p.title.length > 0)
    : [];

  return {
    education: cleanStr(raw?.education, 160),
    course: cleanStr(raw?.course, 140),
    branch: cleanStr(raw?.branch, 140),
    institution: cleanStr(raw?.institution, 160),
    studyYear: cleanStr(raw?.studyYear, 50),
    graduationYear: cleanStr(raw?.graduationYear, 20),
    cgpa: cleanStr(raw?.cgpa, 20),
    location: cleanStr(raw?.location || 'India', 120),
    workModePreference: cleanStr(raw?.workModePreference || 'Any', 30),
    skills: cleanArr(raw?.skills, 40, 60),
    nonTechnicalSkills: cleanArr(raw?.nonTechnicalSkills, 20, 60),
    interests: cleanArr(raw?.interests, 25, 60),
    preferredRoles: cleanArr(raw?.preferredRoles, 12, 80),
    preferredDomain: cleanStr(raw?.preferredDomain, 120),
    careerGoals: cleanStr(raw?.careerGoals, 450),
    projects,
    resumeSummary: cleanStr(raw?.resumeSummary, 2000),
    enrolledCourses: cleanArr(raw?.enrolledCourses, 12, 120),
  };
}

function formatProfilePromptSummary(profile: ReturnType<typeof sanitizeCareerGuidanceProfileInput>): string {
  const lines = [
    `Education: ${[profile.education, profile.course, profile.branch].filter(Boolean).join(' | ') || 'Not specified yet'}`,
    `Institution / Year: ${[profile.institution, profile.studyYear, profile.graduationYear ? `Class of ${profile.graduationYear}` : '', profile.cgpa ? `CGPA ${profile.cgpa}` : ''].filter(Boolean).join(' · ') || 'Not specified'}`,
    `Location & Work Mode: ${profile.location} (${profile.workModePreference})`,
    `Technical Skills (${profile.skills.length}): ${profile.skills.length > 0 ? profile.skills.join(', ') : 'None listed yet'}`,
    `Soft / Non-Technical Skills: ${profile.nonTechnicalSkills.length > 0 ? profile.nonTechnicalSkills.join(', ') : 'None listed'}`,
    `Interests: ${profile.interests.length > 0 ? profile.interests.join(', ') : 'Not specified'}`,
    `Target Roles / Domain: ${[...profile.preferredRoles, profile.preferredDomain].filter(Boolean).join(', ') || 'Open to suggestions'}`,
    `Career Goals: ${profile.careerGoals || 'Not specified yet'}`,
    `Projects (${profile.projects.length}): ${
      profile.projects.length > 0
        ? profile.projects
            .map((p: { title: string; description: string; technologies: string[] }) => `${p.title} [${p.technologies.join(', ')}] — ${p.description}`)
            .join('; ')
        : 'No projects added yet'
    }`,
    `Enrolled YuvaMitraa Courses: ${profile.enrolledCourses.length > 0 ? profile.enrolledCourses.join('; ') : 'None yet'}`,
  ];
  if (profile.resumeSummary) {
    lines.push(`Resume Excerpt: ${profile.resumeSummary.slice(0, 1200)}`);
  }
  return lines.join('\n');
}

// 1. Analyze Student Profile & Recommend Career Paths
app.post('/api/career-guidance/analyze', async (req: Request, res: Response) => {
  try {
    const caller = await authenticateAiCaller(req);
    if (!caller) {
      return res.status(401).json({ error: 'Please sign in to access Personalized Career Guidance.' });
    }

    const profile = sanitizeCareerGuidanceProfileInput(req.body?.profile);
    const language = detectMentorLanguage(req.body?.language, '');

    const prompt = `You are a senior Indian Career Mentor & Academic Advisor inside YuvaMitraa.
Analyze this authenticated student's real profile and produce honest, specific, actionable career guidance.

STUDENT PROFILE:
${formatProfilePromptSummary(profile)}

STRICT RULES:
1. Ground EVERY insight and recommendation in the student's actual education, skills, interests, projects, and career goals above. Never invent skills, projects, or degrees the student does not have.
2. Never mention fake companies, fake courses, or fabricated job statistics.
3. Recommend exactly 4 realistic career paths suited for this student in India (ordered from best fit to exploratory fit).
4. For each career path:
   - Assign fitLevel strictly as "Strong Fit", "Good Fit", or "Emerging Fit" based honestly on how many skills/interests/projects actually align.
   - Provide a clear 2-sentence fitExplanation explicitly referencing the student's profile.
   - List matchedSkills strictly from skills/technologies the student actually has (empty array if beginner with none yet).
   - List 4-6 missingSkills with priority ("Core" or "Recommended") and a specific 1-sentence whyItMatters explanation.
   - List 3 realistic fresher/entry-level job titles in India (typicalRoles).
   - Provide a realistic, hype-free entryOutlookIndia description (no invented salary guarantees).
5. ${MENTOR_LANGUAGE_PROMPTS[language]} (Keep JSON keys in English.)`;

    const response = await generateContentWithRetry(
      {
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              summary: { type: Type.STRING },
              currentStrengths: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    area: { type: Type.STRING },
                    detail: { type: Type.STRING },
                  },
                  required: ['area', 'detail'],
                },
              },
              interestAlignment: { type: Type.STRING },
              readinessGaps: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              careerPaths: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    id: { type: Type.STRING },
                    title: { type: Type.STRING },
                    domain: { type: Type.STRING },
                    fitLevel: { type: Type.STRING },
                    fitExplanation: { type: Type.STRING },
                    matchedSkills: { type: Type.ARRAY, items: { type: Type.STRING } },
                    missingSkills: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          skill: { type: Type.STRING },
                          priority: { type: Type.STRING },
                          whyItMatters: { type: Type.STRING },
                        },
                        required: ['skill', 'priority', 'whyItMatters'],
                      },
                    },
                    typicalRoles: { type: Type.ARRAY, items: { type: Type.STRING } },
                    entryOutlookIndia: { type: Type.STRING },
                  },
                  required: [
                    'id',
                    'title',
                    'domain',
                    'fitLevel',
                    'fitExplanation',
                    'matchedSkills',
                    'missingSkills',
                    'typicalRoles',
                    'entryOutlookIndia',
                  ],
                },
              },
            },
            required: ['summary', 'currentStrengths', 'interestAlignment', 'readinessGaps', 'careerPaths'],
          },
        },
      },
      50000,
      'CareerGuidanceAnalyze'
    );

    const parsed = cleanAndParseJSON(response.text || '{}');
    const rawPaths = Array.isArray(parsed?.careerPaths) ? parsed.careerPaths : [];
    const careerPaths = rawPaths.slice(0, 5).map((cp: any, idx: number) => {
      const title = String(cp?.title || `Career Path ${idx + 1}`).trim().slice(0, 120);
      const rawFit = String(cp?.fitLevel || '').trim();
      const fitLevel: 'Strong Fit' | 'Good Fit' | 'Emerging Fit' =
        rawFit === 'Strong Fit' || rawFit === 'Good Fit' || rawFit === 'Emerging Fit'
          ? rawFit
          : idx === 0
          ? 'Strong Fit'
          : idx <= 2
          ? 'Good Fit'
          : 'Emerging Fit';

      return {
        id:
          String(cp?.id || title)
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-+|-+$/g, '')
            .slice(0, 60) || `career-${idx + 1}`,
        title,
        domain: String(cp?.domain || 'Technology').trim().slice(0, 80),
        fitLevel,
        fitExplanation: String(cp?.fitExplanation || '').trim().slice(0, 500),
        matchedSkills: Array.isArray(cp?.matchedSkills)
          ? cp.matchedSkills.map((s: any) => String(s || '').trim()).filter(Boolean).slice(0, 12)
          : [],
        missingSkills: (Array.isArray(cp?.missingSkills) ? cp.missingSkills : [])
          .slice(0, 8)
          .map((m: any) => ({
            skill: String(m?.skill || '').trim().slice(0, 80),
            priority: String(m?.priority) === 'Recommended' ? ('Recommended' as const) : ('Core' as const),
            whyItMatters: String(m?.whyItMatters || '').trim().slice(0, 260),
          }))
          .filter((m: any) => m.skill.length > 0),
        typicalRoles: Array.isArray(cp?.typicalRoles)
          ? cp.typicalRoles.map((r: any) => String(r || '').trim()).filter(Boolean).slice(0, 5)
          : [],
        entryOutlookIndia: String(cp?.entryOutlookIndia || '').trim().slice(0, 320),
      };
    });

    if (careerPaths.length === 0) {
      return res.status(502).json({ error: 'Could not generate career path recommendations. Please try again.' });
    }

    return res.json({
      summary: String(parsed?.summary || '').trim().slice(0, 700),
      currentStrengths: (Array.isArray(parsed?.currentStrengths) ? parsed.currentStrengths : [])
        .slice(0, 5)
        .map((s: any) => ({
          area: String(s?.area || '').trim().slice(0, 100),
          detail: String(s?.detail || '').trim().slice(0, 300),
        }))
        .filter((s: any) => s.area.length > 0),
      interestAlignment: String(parsed?.interestAlignment || '').trim().slice(0, 500),
      readinessGaps: Array.isArray(parsed?.readinessGaps)
        ? parsed.readinessGaps.map((g: any) => String(g || '').trim()).filter(Boolean).slice(0, 6)
        : [],
      careerPaths,
      generatedAt: new Date().toISOString(),
    });
  } catch (err: any) {
    console.error('[CareerGuidance] Analyze error:', err);
    return sendAiError(res, err, 'Failed to analyze your student career profile.');
  }
});

// 2. Generate Selected Career Plan (Missing Skills, Real Courses & Verified Resources, Step-by-Step Roadmap, Interview Prep)
app.post('/api/career-guidance/career-plan', async (req: Request, res: Response) => {
  try {
    const caller = await authenticateAiCaller(req);
    if (!caller) {
      return res.status(401).json({ error: 'Please sign in to generate your personalized career plan.' });
    }

    const profile = sanitizeCareerGuidanceProfileInput(req.body?.profile);
    const language = detectMentorLanguage(req.body?.language, '');
    const careerRaw = req.body?.selectedCareer || {};
    const careerTitle = String(careerRaw?.title || '').trim().slice(0, 120);
    const careerId =
      String(careerRaw?.id || careerTitle)
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 60) || 'selected-career';
    const careerDomain = String(careerRaw?.domain || '').trim().slice(0, 80);

    if (!careerTitle) {
      return res.status(400).json({ error: 'Please select a career path first.' });
    }

    // Strict verified catalog courses sent from the app (prevent fake courses)
    type CatalogCourseSummary = {
      id: string;
      title: string;
      category: string;
      level: string;
      durationHours: number;
      skillsTaught: string[];
    };

    const catalogCourses: CatalogCourseSummary[] = (Array.isArray(req.body?.catalogCourses) ? req.body.catalogCourses : [])
      .slice(0, 30)
      .map((c: any): CatalogCourseSummary => ({
        id: String(c?.id || '').trim().slice(0, 80),
        title: String(c?.title || '').trim().slice(0, 160),
        category: String(c?.category || '').trim().slice(0, 60),
        level: String(c?.level || 'Beginner').trim().slice(0, 40),
        durationHours: Number(c?.durationHours) || 0,
        skillsTaught: Array.isArray(c?.skillsTaught) ? c.skillsTaught.map(String).slice(0, 10) : [],
      }))
      .filter((c: CatalogCourseSummary) => Boolean(c.id && c.title));

    const catalogById = new Map<string, CatalogCourseSummary>(
      catalogCourses.map((c: CatalogCourseSummary) => [c.id, c])
    );
    const portalById = new Map<string, VerifiedOfficialPortal>(
      VERIFIED_OFFICIAL_LEARNING_PORTALS.map((p) => [p.id, p])
    );

    const prompt = `You are a Personal AI Career Mentor inside YuvaMitraa building a deep, honest, step-by-step career plan for:
SELECTED CAREER PATH: "${careerTitle}" (Domain: ${careerDomain || 'General'})

STUDENT PROFILE:
${formatProfilePromptSummary(profile)}

REAL YUVAMITRAA COURSES AVAILABLE (ONLY choose IDs from this exact list for yuvamitraa-course items):
${catalogCourses.map((c: CatalogCourseSummary) => `- id="${c.id}" | "${c.title}" (${c.category}, ${c.level}, ${c.durationHours}h) | topics: ${c.skillsTaught.join(', ')}`).join('\n') || 'None'}

VERIFIED OFFICIAL PUBLIC LEARNING PORTALS (ONLY choose IDs from this exact list for official-portal items):
${VERIFIED_OFFICIAL_LEARNING_PORTALS.map((p) => `- id="${p.id}" | "${p.title}" by ${p.provider} | topics: ${p.topics.join(', ')}`).join('\n')}

STRICT RULES:
1. Build a 4-stage step-by-step roadmap tailored to this student's EXISTING skills (do not waste Stage 1 repeating skills they already listed; build logically from where they are today).
   - Stage 1: Foundation & Core Gap Closure
   - Stage 2: Applied Tools & Intermediate Mastery
   - Stage 3: Portfolio Projects & Real-World Practice
   - Stage 4: Internship & Interview Readiness
   - Each stage must have 3-4 concrete, checkable tasks with unique IDs like "${careerId}-s1-t1", realistic estimatedHours (2-20), targetSkill, and a clear milestoneDeliverable.
2. For missingSkillBreakdown: identify 5-7 specific skills the student is missing for "${careerTitle}" (skip skills already in their profile), mark priority ("Core" or "Recommended"), and give a clear 1-sentence whyItMatters explanation.
3. For coursePicks: select 2-4 matching real YuvaMitraa course IDs from the list above (ONLY if genuinely relevant to "${careerTitle}" or its missing skills!) and 3-4 matching official portal IDs from the verified portal list above. For EACH pick, specify the exact targetSkill it addresses and a clear 1-sentence reason why it helps this student. NEVER invent course IDs or external URLs!
4. For interviewQuestions: generate 6 tailored interview questions for "${careerTitle}":
   - 2 "Technical" questions testing core concepts & missing skills
   - 2 "Project Deep-Dive" questions directly referencing the student's listed projects (or portfolio project design if they have no projects yet)
   - 2 "Behavioral" questions for fresher/internship interviews using STAR format
   - Each question must include difficulty ("Beginner" | "Intermediate" | "Advanced"), whyAsked (explanation), 3-4 keyPointsToCover, and a concise sampleFramework.
5. ${MENTOR_LANGUAGE_PROMPTS[language]} (Keep JSON keys, IDs, and enum values in English.)`;

    const response = await generateContentWithRetry(
      {
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              overview: { type: Type.STRING },
              estimatedTimeline: { type: Type.STRING },
              missingSkillBreakdown: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    skill: { type: Type.STRING },
                    priority: { type: Type.STRING },
                    whyItMatters: { type: Type.STRING },
                  },
                  required: ['skill', 'priority', 'whyItMatters'],
                },
              },
              coursePicks: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    kind: { type: Type.STRING },
                    refId: { type: Type.STRING },
                    targetSkill: { type: Type.STRING },
                    reason: { type: Type.STRING },
                  },
                  required: ['kind', 'refId', 'targetSkill', 'reason'],
                },
              },
              roadmapStages: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    stageNumber: { type: Type.INTEGER },
                    title: { type: Type.STRING },
                    timeframe: { type: Type.STRING },
                    objective: { type: Type.STRING },
                    whyThisStage: { type: Type.STRING },
                    milestoneDeliverable: { type: Type.STRING },
                    tasks: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          id: { type: Type.STRING },
                          title: { type: Type.STRING },
                          detail: { type: Type.STRING },
                          targetSkill: { type: Type.STRING },
                          estimatedHours: { type: Type.INTEGER },
                        },
                        required: ['id', 'title', 'detail', 'targetSkill', 'estimatedHours'],
                      },
                    },
                  },
                  required: [
                    'stageNumber',
                    'title',
                    'timeframe',
                    'objective',
                    'whyThisStage',
                    'milestoneDeliverable',
                    'tasks',
                  ],
                },
              },
              interviewQuestions: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    id: { type: Type.STRING },
                    category: { type: Type.STRING },
                    difficulty: { type: Type.STRING },
                    question: { type: Type.STRING },
                    whyAsked: { type: Type.STRING },
                    keyPointsToCover: { type: Type.ARRAY, items: { type: Type.STRING } },
                    sampleFramework: { type: Type.STRING },
                  },
                  required: ['id', 'category', 'difficulty', 'question', 'whyAsked', 'keyPointsToCover', 'sampleFramework'],
                },
              },
            },
            required: [
              'overview',
              'estimatedTimeline',
              'missingSkillBreakdown',
              'coursePicks',
              'roadmapStages',
              'interviewQuestions',
            ],
          },
        },
      },
      60000,
      'CareerGuidancePlan'
    );

    const parsed = cleanAndParseJSON(response.text || '{}');

    // Strictly resolve ONLY real catalog courses and verified official portals
    const learningResources: Array<{
      id: string;
      title: string;
      provider: string;
      type: 'yuvamitraa-course' | 'official-portal';
      targetSkill: string;
      reason: string;
      courseId?: string;
      url?: string;
      duration?: string;
      level?: string;
    }> = [];
    const seenResourceKeys = new Set<string>();

    for (const pick of Array.isArray(parsed?.coursePicks) ? parsed.coursePicks : []) {
      const refId = String(pick?.refId || '').trim();
      const targetSkill = String(pick?.targetSkill || careerTitle).trim().slice(0, 80);
      const reason = String(pick?.reason || '').trim().slice(0, 280);
      if (!refId || seenResourceKeys.has(refId)) continue;

      if (catalogById.has(refId)) {
        const course = catalogById.get(refId)!;
        seenResourceKeys.add(refId);
        learningResources.push({
          id: `ym-${course.id}`,
          title: course.title,
          provider: 'YuvaMitraa Course Catalog',
          type: 'yuvamitraa-course',
          targetSkill,
          reason: reason || `Builds ${targetSkill} directly inside YuvaMitraa with hands-on quizzes and certificate.`,
          courseId: course.id,
          duration: course.durationHours ? `${course.durationHours} hrs` : undefined,
          level: course.level,
        });
      } else if (portalById.has(refId)) {
        const portal = portalById.get(refId)!;
        seenResourceKeys.add(refId);
        learningResources.push({
          id: portal.id,
          title: portal.title,
          provider: portal.provider,
          type: 'official-portal',
          targetSkill,
          reason: reason || `Official public learning resource covering ${targetSkill}.`,
          url: sanitizeSafeExternalUrl(portal.url),
          level: portal.level,
        });
      }
    }

    // Always ensure at least SWAYAM / NPTEL verified fallback if AI returned too few valid IDs
    if (learningResources.length < 2) {
      for (const fallbackPortal of VERIFIED_OFFICIAL_LEARNING_PORTALS.slice(0, 2)) {
        if (!seenResourceKeys.has(fallbackPortal.id)) {
          seenResourceKeys.add(fallbackPortal.id);
          learningResources.push({
            id: fallbackPortal.id,
            title: fallbackPortal.title,
            provider: fallbackPortal.provider,
            type: 'official-portal',
            targetSkill: careerDomain || careerTitle,
            reason: `Verified public Indian learning portal offering free courses relevant to ${careerTitle}.`,
            url: fallbackPortal.url,
            level: fallbackPortal.level,
          });
        }
      }
    }

    const missingSkillBreakdown = (Array.isArray(parsed?.missingSkillBreakdown) ? parsed.missingSkillBreakdown : [])
      .slice(0, 8)
      .map((m: any) => ({
        skill: String(m?.skill || '').trim().slice(0, 80),
        priority: String(m?.priority) === 'Recommended' ? ('Recommended' as const) : ('Core' as const),
        whyItMatters: String(m?.whyItMatters || '').trim().slice(0, 260),
      }))
      .filter((m: any) => m.skill.length > 0);

    const roadmapStages = (Array.isArray(parsed?.roadmapStages) ? parsed.roadmapStages : [])
      .slice(0, 5)
      .map((st: any, sIdx: number) => ({
        stageNumber: Number(st?.stageNumber) || sIdx + 1,
        title: String(st?.title || `Stage ${sIdx + 1}`).trim().slice(0, 120),
        timeframe: String(st?.timeframe || `Weeks ${sIdx * 3 + 1}–${(sIdx + 1) * 3}`).trim().slice(0, 60),
        objective: String(st?.objective || '').trim().slice(0, 260),
        whyThisStage: String(st?.whyThisStage || '').trim().slice(0, 280),
        milestoneDeliverable: String(st?.milestoneDeliverable || '').trim().slice(0, 220),
        tasks: (Array.isArray(st?.tasks) ? st.tasks : [])
          .slice(0, 5)
          .map((t: any, tIdx: number) => ({
            id:
              `${careerId}-s${sIdx + 1}-t${tIdx + 1}`
                .replace(/[^a-zA-Z0-9_-]/g, '')
                .slice(0, 80),
            title: String(t?.title || '').trim().slice(0, 140),
            detail: String(t?.detail || '').trim().slice(0, 280),
            targetSkill: String(t?.targetSkill || '').trim().slice(0, 80),
            estimatedHours: Math.max(1, Math.min(40, Number(t?.estimatedHours) || 5)),
          }))
          .filter((t: any) => t.title.length > 0),
      }))
      .filter((st: any) => st.tasks.length > 0);

    const validCategories = new Set(['Technical', 'Project Deep-Dive', 'Behavioral']);
    const validDiffs = new Set(['Beginner', 'Intermediate', 'Advanced']);
    const interviewQuestions = (Array.isArray(parsed?.interviewQuestions) ? parsed.interviewQuestions : [])
      .slice(0, 8)
      .map((q: any, qIdx: number) => {
        const cat = validCategories.has(String(q?.category)) ? String(q.category) : 'Technical';
        const diff = validDiffs.has(String(q?.difficulty)) ? String(q.difficulty) : 'Intermediate';
        return {
          id: `${careerId}-q${qIdx + 1}`.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80),
          category: cat as 'Technical' | 'Project Deep-Dive' | 'Behavioral',
          difficulty: diff as 'Beginner' | 'Intermediate' | 'Advanced',
          question: String(q?.question || '').trim().slice(0, 320),
          whyAsked: String(q?.whyAsked || '').trim().slice(0, 280),
          keyPointsToCover: Array.isArray(q?.keyPointsToCover)
            ? q.keyPointsToCover.map((kp: any) => String(kp || '').trim()).filter(Boolean).slice(0, 5)
            : [],
          sampleFramework: String(q?.sampleFramework || '').trim().slice(0, 420),
        };
      })
      .filter((q: any) => q.question.length > 0);

    return res.json({
      careerId,
      careerTitle,
      overview: String(parsed?.overview || '').trim().slice(0, 500),
      estimatedTimeline: String(parsed?.estimatedTimeline || '10–14 Weeks').trim().slice(0, 60),
      missingSkillBreakdown,
      learningResources: learningResources.slice(0, 8),
      roadmapStages,
      interviewQuestions,
      generatedAt: new Date().toISOString(),
    });
  } catch (err: any) {
    console.error('[CareerGuidance] Career plan error:', err);
    return sendAiError(res, err, 'Failed to generate your selected career roadmap and learning plan.');
  }
});

// 3. On-Demand Targeted Interview Prep Question Set for Selected Career
app.post('/api/career-guidance/interview-prep', async (req: Request, res: Response) => {
  try {
    const caller = await authenticateAiCaller(req);
    if (!caller) {
      return res.status(401).json({ error: 'Please sign in to generate interview preparation questions.' });
    }

    const profile = sanitizeCareerGuidanceProfileInput(req.body?.profile);
    const careerTitle = String(req.body?.careerTitle || '').trim().slice(0, 120);
    const category = String(req.body?.category || 'All').trim();
    const difficulty = String(req.body?.difficulty || 'Intermediate').trim();

    if (!careerTitle) {
      return res.status(400).json({ error: 'Career title is required to generate interview questions.' });
    }

    const categoryInstruction =
      category === 'Technical' || category === 'Project Deep-Dive' || category === 'Behavioral'
        ? `Generate 5 distinct "${category}" interview questions at ${difficulty} level.`
        : `Generate 6 distinct interview questions at ${difficulty} level: 2 Technical, 2 Project Deep-Dive (referencing the student's actual projects if listed), and 2 Behavioral (STAR).`;

    const prompt = `You are a technical hiring manager & Indian campus placement interviewer preparing a student for "${careerTitle}" internships and entry-level roles.

STUDENT PROFILE:
${formatProfilePromptSummary(profile)}

TASK:
${categoryInstruction}
Make every question fresh, realistic, and tailored to this student's background. Never invent fake company names. Include why interviewers ask each question, 3-4 key points to cover, and a concise sampleFramework.`;

    const response = await generateContentWithRetry(
      {
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              questions: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    category: { type: Type.STRING },
                    difficulty: { type: Type.STRING },
                    question: { type: Type.STRING },
                    whyAsked: { type: Type.STRING },
                    keyPointsToCover: { type: Type.ARRAY, items: { type: Type.STRING } },
                    sampleFramework: { type: Type.STRING },
                  },
                  required: ['category', 'difficulty', 'question', 'whyAsked', 'keyPointsToCover', 'sampleFramework'],
                },
              },
            },
            required: ['questions'],
          },
        },
      },
      45000,
      'CareerGuidanceInterviewPrep'
    );

    const parsed = cleanAndParseJSON(response.text || '{}');
    const validCategories = new Set(['Technical', 'Project Deep-Dive', 'Behavioral']);
    const validDiffs = new Set(['Beginner', 'Intermediate', 'Advanced']);
    const stamp = Date.now().toString(36);
    const questions = (Array.isArray(parsed?.questions) ? parsed.questions : [])
      .slice(0, 8)
      .map((q: any, idx: number) => ({
        id: `iq-${stamp}-${idx + 1}`,
        category: (validCategories.has(String(q?.category))
          ? String(q.category)
          : category === 'Project Deep-Dive' || category === 'Behavioral'
          ? category
          : 'Technical') as 'Technical' | 'Project Deep-Dive' | 'Behavioral',
        difficulty: (validDiffs.has(String(q?.difficulty))
          ? String(q.difficulty)
          : validDiffs.has(difficulty)
          ? difficulty
          : 'Intermediate') as 'Beginner' | 'Intermediate' | 'Advanced',
        question: String(q?.question || '').trim().slice(0, 320),
        whyAsked: String(q?.whyAsked || '').trim().slice(0, 280),
        keyPointsToCover: Array.isArray(q?.keyPointsToCover)
          ? q.keyPointsToCover.map((kp: any) => String(kp || '').trim()).filter(Boolean).slice(0, 5)
          : [],
        sampleFramework: String(q?.sampleFramework || '').trim().slice(0, 420),
      }))
      .filter((q: any) => q.question.length > 0);

    return res.json({ questions });
  } catch (err: any) {
    console.error('[CareerGuidance] Interview prep error:', err);
    return sendAiError(res, err, 'Failed to generate interview preparation questions.');
  }
});

// Process Level Error Guards
process.on('uncaughtException', (err) => {
  console.error('[Process Error] Uncaught Exception:', err);
});

process.on('unhandledRejection', (reason, promise) => {
  console.error('[Process Error] Unhandled Rejection at:', promise, 'reason:', reason);
});

// Vite Middleware integration for development / Static file serving for production
async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(path.resolve(__dirname, 'dist')));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.resolve(__dirname, 'dist', 'index.html'));
    });
  }

  const server = app.listen(port, host, () => {
    console.log(`YuvaMitraa server running on http://${host}:${port}`);
  });

  server.on('error', (err: any) => {
    if (err.code === 'EADDRINUSE') {
      console.error(`[Server Alert] Port ${port} is currently in use. Cleaning up...`);
    } else {
      console.error('[Server Alert] Server error:', err);
    }
  });
}

startServer();
