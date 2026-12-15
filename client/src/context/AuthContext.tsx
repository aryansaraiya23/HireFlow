import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import {
  fetchCurrentUser,
  loginUser,
  logoutUser,
  registerCandidate as apiRegisterCandidate,
  registerRecruiter as apiRegisterRecruiter,
  type AuthUser,
  type LoginPayload,
  type RegisterPayload,
} from '../lib/api';

interface AuthContextValue {
  user: AuthUser | null;
  isLoading: boolean;
  login: (payload: LoginPayload) => Promise<AuthUser>;
  registerCandidate: (payload: RegisterPayload) => Promise<AuthUser>;
  registerRecruiter: (payload: RegisterPayload) => Promise<AuthUser>;
  logout: () => Promise<void>;
  refreshSession: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  const refreshSession = useCallback(async () => {
    try {
      const current = await fetchCurrentUser();
      setUser(current);
    } catch {
      setUser(null);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshSession();
  }, [refreshSession]);

  const login = useCallback(async (payload: LoginPayload): Promise<AuthUser> => {
    const loggedInUser = await loginUser(payload);
    setUser(loggedInUser);
    return loggedInUser;
  }, []);

  const registerCandidate = useCallback(async (payload: RegisterPayload): Promise<AuthUser> => {
    const createdUser = await apiRegisterCandidate(payload);
    setUser(createdUser);
    return createdUser;
  }, []);

  const registerRecruiter = useCallback(async (payload: RegisterPayload): Promise<AuthUser> => {
    const createdUser = await apiRegisterRecruiter(payload);
    setUser(createdUser);
    return createdUser;
  }, []);

  const logout = useCallback(async () => {
    await logoutUser();
    setUser(null);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        isLoading,
        login,
        registerCandidate,
        registerRecruiter,
        logout,
        refreshSession,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return ctx;
}
