import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { CandidateLoginPage } from './pages/auth/CandidateLoginPage';
import { CandidateSignupPage } from './pages/auth/CandidateSignupPage';
import { ForgotPasswordPage } from './pages/auth/ForgotPasswordPage';
import { RecruiterLoginPage } from './pages/auth/RecruiterLoginPage';
import { RecruiterSignupPage } from './pages/auth/RecruiterSignupPage';
import { RoleSelectPage } from './pages/auth/RoleSelectPage';
import { LandingPage } from './pages/LandingPage';
import { NotFoundPage } from './pages/NotFoundPage';

export function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<LandingPage />} />
        <Route path="/auth" element={<RoleSelectPage />} />
        <Route path="/candidate/login" element={<CandidateLoginPage />} />
        <Route path="/candidate/signup" element={<CandidateSignupPage />} />
        <Route path="/recruiter/login" element={<RecruiterLoginPage />} />
        <Route path="/recruiter/signup" element={<RecruiterSignupPage />} />
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Routes>
    </BrowserRouter>
  );
}

export default App;
