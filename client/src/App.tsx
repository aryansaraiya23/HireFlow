import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { ProtectedRoute, PublicOnlyRoute } from './components/auth/ProtectedRoute';
import { AuthProvider } from './context/AuthContext';
import { CandidateLoginPage } from './pages/auth/CandidateLoginPage';
import { CandidateSignupPage } from './pages/auth/CandidateSignupPage';
import { ForgotPasswordPage } from './pages/auth/ForgotPasswordPage';
import { RecruiterLoginPage } from './pages/auth/RecruiterLoginPage';
import { RecruiterSignupPage } from './pages/auth/RecruiterSignupPage';
import { RoleSelectPage } from './pages/auth/RoleSelectPage';
import { CandidateDashboardPage } from './pages/candidate/CandidateDashboardPage';
import { LandingPage } from './pages/LandingPage';
import { NotFoundPage } from './pages/NotFoundPage';
import { RecruiterDashboardPage } from './pages/recruiter/RecruiterDashboardPage';

export function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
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
            path="/recruiter/dashboard"
            element={
              <ProtectedRoute allowedRoles={['recruiter']}>
                <RecruiterDashboardPage />
              </ProtectedRoute>
            }
          />
          <Route path="*" element={<NotFoundPage />} />
        </Routes>
      </AuthProvider>
    </BrowserRouter>
  );
}

export default App;
