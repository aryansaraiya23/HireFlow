import { AuthLayout } from '../../components/auth/AuthLayout';
import { LoginForm } from '../../components/auth/LoginForm';

export function CandidateLoginPage() {
  return (
    <AuthLayout
      role="candidate"
      mode="login"
      title="Candidate sign in"
      subtitle="Access your applications, interview links, and offer letters."
    >
      <LoginForm role="candidate" />
    </AuthLayout>
  );
}
