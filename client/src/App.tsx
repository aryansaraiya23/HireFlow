import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { ProtectedRoute, PublicOnlyRoute } from './components/auth/ProtectedRoute';
import { AuthProvider } from './context/AuthContext';
import { SocketProvider } from './context/SocketContext';
import { CandidateLoginPage } from './pages/auth/CandidateLoginPage';
import { CandidateSignupPage } from './pages/auth/CandidateSignupPage';
import { ForgotPasswordPage } from './pages/auth/ForgotPasswordPage';
import { RecruiterLoginPage } from './pages/auth/RecruiterLoginPage';
import { RecruiterSignupPage } from './pages/auth/RecruiterSignupPage';
import { RoleSelectPage } from './pages/auth/RoleSelectPage';
import { CandidateApplicationsPage } from './pages/candidate/CandidateApplicationsPage';
import { CandidateDashboardPage } from './pages/candidate/CandidateDashboardPage';
import { CandidateInvitationsPage } from './pages/candidate/CandidateInvitationsPage';
import { CandidateProfilePage } from './pages/candidate/CandidateProfilePage';
import { CompaniesDirectoryPage } from './pages/companies/CompaniesDirectoryPage';
import { CompanyDetailPage } from './pages/companies/CompanyDetailPage';
import { JobDetailPage } from './pages/jobs/JobDetailPage';
import { JobsBoardPage } from './pages/jobs/JobsBoardPage';
import { LandingPage } from './pages/LandingPage';
import { MessagesPage } from './pages/messages/MessagesPage';
import { NotFoundPage } from './pages/NotFoundPage';
import { JobApplicantsPage } from './pages/recruiter/JobApplicantsPage';
import { RecruiterCandidatesPage } from './pages/recruiter/RecruiterCandidatesPage';
import { RecruiterCompanyPage } from './pages/recruiter/RecruiterCompanyPage';
import { RecruiterDashboardPage } from './pages/recruiter/RecruiterDashboardPage';
import { RecruiterJobMatchesPage } from './pages/recruiter/RecruiterJobMatchesPage';
import { RecruiterJobsPage } from './pages/recruiter/RecruiterJobsPage';
import { RecruiterProfilePage } from './pages/recruiter/RecruiterProfilePage';

export function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <SocketProvider>
          <Routes>
          <Route path="/" element={<LandingPage />} />
          <Route
            path="/auth"
            element={
              <PublicOnlyRoute>
                <RoleSelectPage />
              </PublicOnlyRoute>
            }
          />
          <Route
            path="/candidate/login"
            element={
              <PublicOnlyRoute>
                <CandidateLoginPage />
              </PublicOnlyRoute>
            }
          />
          <Route
            path="/candidate/signup"
            element={
              <PublicOnlyRoute>
                <CandidateSignupPage />
              </PublicOnlyRoute>
            }
          />
          <Route
            path="/recruiter/login"
            element={
              <PublicOnlyRoute>
                <RecruiterLoginPage />
              </PublicOnlyRoute>
            }
          />
          <Route
            path="/recruiter/signup"
            element={
              <PublicOnlyRoute>
                <RecruiterSignupPage />
              </PublicOnlyRoute>
            }
          />
          <Route path="/forgot-password" element={<ForgotPasswordPage />} />
          <Route
            path="/candidate/dashboard"
            element={
              <ProtectedRoute allowedRoles={['candidate']}>
                <CandidateDashboardPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/candidate/profile"
            element={
              <ProtectedRoute allowedRoles={['candidate']}>
                <CandidateProfilePage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/candidate/applications"
            element={
              <ProtectedRoute allowedRoles={['candidate']}>
                <CandidateApplicationsPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/candidate/invitations"
            element={
              <ProtectedRoute allowedRoles={['candidate']}>
                <CandidateInvitationsPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/companies"
            element={
              <ProtectedRoute allowedRoles={['candidate', 'recruiter']}>
                <CompaniesDirectoryPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/companies/:companyIdOrSlug"
            element={
              <ProtectedRoute allowedRoles={['candidate', 'recruiter']}>
                <CompanyDetailPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/jobs"
            element={
              <ProtectedRoute allowedRoles={['candidate', 'recruiter']}>
                <JobsBoardPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/jobs/:jobId"
            element={
              <ProtectedRoute allowedRoles={['candidate', 'recruiter']}>
                <JobDetailPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/recruiter/dashboard"
            element={
              <ProtectedRoute allowedRoles={['recruiter']}>
                <RecruiterDashboardPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/recruiter/jobs"
            element={
              <ProtectedRoute allowedRoles={['recruiter']}>
                <RecruiterJobsPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/recruiter/jobs/:jobId/applicants"
            element={
              <ProtectedRoute allowedRoles={['recruiter']}>
                <JobApplicantsPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/recruiter/jobs/:jobId/matches"
            element={
              <ProtectedRoute allowedRoles={['recruiter']}>
                <RecruiterJobMatchesPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/recruiter/candidates"
            element={
              <ProtectedRoute allowedRoles={['recruiter']}>
                <RecruiterCandidatesPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/recruiter/profile"
            element={
              <ProtectedRoute allowedRoles={['recruiter']}>
                <RecruiterProfilePage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/recruiter/company"
            element={
              <ProtectedRoute allowedRoles={['recruiter']}>
                <RecruiterCompanyPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/messages"
            element={
              <ProtectedRoute allowedRoles={['candidate', 'recruiter']}>
                <MessagesPage />
              </ProtectedRoute>
            }
          />
          <Route path="*" element={<NotFoundPage />} />
        </Routes>
        </SocketProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}

export default App;
