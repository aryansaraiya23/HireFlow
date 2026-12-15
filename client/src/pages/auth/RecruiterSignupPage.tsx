import { AuthLayout } from '../../components/auth/AuthLayout';
import { SignupForm } from '../../components/auth/SignupForm';

export function RecruiterSignupPage() {
  return (
    <AuthLayout
      role="recruiter"
      mode="signup"
      title="Create recruiter account"
      subtitle="Set up your hiring workspace and publish your first role."
    >
      <SignupForm role="recruiter" />
    </AuthLayout>
  );
}
