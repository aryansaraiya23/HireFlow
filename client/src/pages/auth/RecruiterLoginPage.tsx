import { AuthLayout } from '../../components/auth/AuthLayout';
import { LoginForm } from '../../components/auth/LoginForm';

export function RecruiterLoginPage() {
  return (
    <AuthLayout
      role="recruiter"
      mode="login"
      title="Recruiter sign in"
      subtitle="Manage open roles, matched candidates, and hiring pipelines."
    >
      <LoginForm role="recruiter" />
    </AuthLayout>
  );
}
