import { AuthLayout } from '../../components/auth/AuthLayout';
import { SignupForm } from '../../components/auth/SignupForm';

export function CandidateSignupPage() {
  return (
    <AuthLayout
      role="candidate"
      mode="signup"
      title="Create candidate account"
      subtitle="Start discovering matched roles and tracking your hiring progress."
    >
      <SignupForm role="candidate" />
    </AuthLayout>
  );
}
