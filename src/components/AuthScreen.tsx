import React, {useState} from 'react';
import {AlertCircle, Check, Lock, Shield, UserCheck} from 'lucide-react';
import {motion} from 'motion/react';
import {api, ApiError, type VaultUser} from '../lib/api';

function getPasswordChecks(pw: string) {
  return [
    {label: '8–32 characters', ok: pw.length >= 8 && pw.length <= 32},
    {label: '1 lowercase (a-z)', ok: /[a-z]/.test(pw)},
    {label: '1 uppercase (A-Z)', ok: /[A-Z]/.test(pw)},
    {label: '1 number (0-9)', ok: /[0-9]/.test(pw)},
    {label: '1 symbol (!@#$…)', ok: /[^A-Za-z0-9]/.test(pw)},
  ];
}

interface AuthScreenProps {
  onAuthenticated: (user: VaultUser) => void;
  pendingShareToken?: string | null;
}

export function AuthScreen({
  onAuthenticated,
  pendingShareToken,
}: AuthScreenProps) {
  const [screen, setScreen] = useState<'login' | 'signup'>('login');

  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');

  const [signupName, setSignupName] = useState('');
  const [signupEmail, setSignupEmail] = useState('');
  const [signupRoleId, setSignupRoleId] = useState('');
  const [signupPassword, setSignupPassword] = useState('');

  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const user = await api.login({
        identifier: identifier.trim(),
        password,
      });
      onAuthenticated(user);
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError('Unable to reach LOCKDOC authentication server.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSignup(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const failed = getPasswordChecks(signupPassword).find((c) => !c.ok);
    if (failed) {
      setError(`Password requirement not met: ${failed.label}.`);
      return;
    }
    setSubmitting(true);
    try {
      const user = await api.signup({
        name: signupName.trim(),
        email: signupEmail.trim(),
        password: signupPassword,
        roleId: signupRoleId.trim() || undefined,
      });
      onAuthenticated(user);
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError('Unable to create account.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  function fillUserDemo() {
    setScreen('login');
    setError(null);
    setIdentifier('user1@gmail.com');
    setPassword(['Q!w2', '1111'].join(''));
  }

  return (
    <div className="relative min-h-screen bg-[#0B1D3F] text-[#F9F8F6] flex items-center justify-center p-6 overflow-hidden">
      {/* Full-bleed Login Background Video */}
      <video
        autoPlay
        loop
        muted
        playsInline
        aria-hidden="true"
        className="fixed inset-0 w-full h-full object-cover pointer-events-none z-0"
      >
        <source src="/assets/aistudio/BGI_f13491fb.mp4" type="video/mp4" />
      </video>
      <div
        aria-hidden="true"
        className="fixed inset-0 bg-[#08152E]/25 pointer-events-none z-0"
      />

      <div className="relative z-10 w-full max-w-[1200px] grid lg:grid-cols-12 gap-6 items-stretch">
        {/* Left Column: Vault Overview & Workflow Sample Credentials */}
        <section className="lg:col-span-6 rounded-[14px] glass-card-clear p-6 sm:p-8 flex flex-col justify-between gap-6">
          <div className="space-y-6">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-[8px] bg-white/5 border border-[#10B981]/60 flex items-center justify-center shrink-0">
                <Shield className="w-5 h-5 text-[#10B981]" />
              </div>
              <span className="text-[20px] font-semibold tracking-tight text-[#F9F8F6] whitespace-nowrap">
                LOCKDOC
              </span>
            </div>

            <div className="space-y-3">
              <h1 className="text-[28px] font-semibold text-[#F9F8F6] leading-tight drop-shadow-xs">
                Owner-controlled document vault with provable access.
              </h1>
              <p className="text-[16px] text-[#E6F0FF] leading-relaxed">
                Upload private files, message other users, and grant exact Read
                or Download access to specific recipients. Only the person who
                uploads a document can share it, revoke access immediately, or
                inspect its live Activity log.
              </p>
            </div>

            {/* Workflow Sample Demo Box (user-1 only) */}
            <div className="rounded-[12px] glass-subcard-clear p-4 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[14px] font-medium text-[#10B981]">
                  This is a sample to demonstrate the workflow
                </span>
              </div>

              <div className="rounded-[10px] bg-white/[0.04] border border-white/20 p-4 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[14px] font-semibold text-[#F9F8F6]">
                    User Demo (user-1)
                  </span>
                  <button
                    type="button"
                    onClick={fillUserDemo}
                    className="px-3 py-1 rounded-[6px] bg-[#10B981]/20 border border-[#10B981]/50 text-[12px] font-medium text-[#10B981] hover:bg-[#10B981]/30 transition-colors whitespace-nowrap cursor-pointer"
                  >
                    Fill user-1
                  </button>
                </div>
                <div className="space-y-1 font-mono text-[13px] tabular-nums">
                  <div className="text-[#D4E4FF]">
                    User ID:{' '}
                    <span className="text-[#F9F8F6]">user-1</span>
                  </div>
                  <div className="text-[#D4E4FF]">
                    Email:{' '}
                    <span className="text-[#F9F8F6]">user1@gmail.com</span>
                  </div>
                  <div className="text-[#D4E4FF]">
                    Password:{' '}
                    <span className="text-[#F9F8F6]">Q!w21111</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Right Column: Unified Login Page / Create Account Card */}
        <section className="lg:col-span-6 rounded-[14px] glass-card-clear p-6 sm:p-8 flex flex-col justify-center">
          <div className="w-full max-w-md mx-auto space-y-6">
            {pendingShareToken && (
              <div className="p-4 rounded-[10px] glass-subcard-clear border-[#10B981]/50 text-[14px] text-[#F9F8F6]">
                <p className="font-medium text-[#10B981]">
                  Shared document link detected
                </p>
                <p className="mt-1 text-[#D4E4FF]">
                  Sign in with your authorized user account to verify access.
                </p>
              </div>
            )}

            <div className="flex items-center justify-between gap-4">
              <div>
                <h2 className="text-[20px] font-semibold text-[#F9F8F6]">
                  {screen === 'login' ? 'Login Page' : 'Create Account'}
                </h2>
                <p className="text-[14px] text-[#D4E4FF] mt-1">
                  {screen === 'login'
                    ? 'Sign in with your User ID (user-1 to user-10) or email.'
                    : 'Register a new LOCKDOC user account (user-11 to user-50).'}
                </p>
              </div>
            </div>

            {/* Screen Switcher */}
            <div className="grid grid-cols-2 p-1 rounded-[8px] bg-white/[0.05] border border-white/20">
              <button
                type="button"
                onClick={() => {
                  setScreen('login');
                  setError(null);
                }}
                className={`py-2 px-4 text-[14px] font-medium rounded-[6px] transition-colors whitespace-nowrap cursor-pointer ${
                  screen === 'login'
                    ? 'bg-white/15 text-[#F9F8F6] border border-[#10B981]/60'
                    : 'text-[#D4E4FF] hover:text-[#F9F8F6]'
                }`}
              >
                Login Page
              </button>
              <button
                type="button"
                onClick={() => {
                  setScreen('signup');
                  setError(null);
                }}
                className={`py-2 px-4 text-[14px] font-medium rounded-[6px] transition-colors whitespace-nowrap cursor-pointer ${
                  screen === 'signup'
                    ? 'bg-white/15 text-[#F9F8F6] border border-[#10B981]/60'
                    : 'text-[#D4E4FF] hover:text-[#F9F8F6]'
                }`}
              >
                Create Account
              </button>
            </div>

            {error && (
              <motion.div
                initial={{opacity: 0}}
                animate={{opacity: 1}}
                transition={{duration: 0.25, ease: 'linear'}}
                role="alert"
                className="flex items-start gap-2.5 p-3.5 rounded-[8px] bg-black/35 backdrop-blur-md border border-[#F59E0B]/70 text-[14px] text-[#F9F8F6]"
              >
                <AlertCircle className="w-4 h-4 text-[#F59E0B] shrink-0 mt-0.5" />
                <span>{error}</span>
              </motion.div>
            )}

            {screen === 'login' ? (
              <form onSubmit={handleLogin} className="space-y-4">
                <div className="space-y-1.5">
                  <label
                    htmlFor="login-identifier"
                    className="block text-[14px] font-medium text-[#D4E4FF]"
                  >
                    User ID or Email
                  </label>
                  <input
                    id="login-identifier"
                    type="text"
                    required
                    value={identifier}
                    onChange={(e) => setIdentifier(e.target.value)}
                    placeholder="user1@gmail.com or user-1"
                    className="w-full h-11 px-3.5 rounded-[8px] bg-white/[0.06] border border-white/25 text-[16px] text-[#F9F8F6] placeholder:text-white/55 focus:bg-white/10 focus:border-[#10B981] focus:outline-none"
                  />
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="login-password"
                    className="block text-[14px] font-medium text-[#D4E4FF]"
                  >
                    Password
                  </label>
                  <input
                    id="login-password"
                    type="password"
                    required
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter password"
                    className="w-full h-11 px-3.5 rounded-[8px] bg-white/[0.06] border border-white/25 text-[16px] text-[#F9F8F6] placeholder:text-white/55 focus:bg-white/10 focus:border-[#10B981] focus:outline-none"
                  />
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full h-11 px-5 rounded-[8px] bg-[#10B981] hover:bg-[#059669] disabled:opacity-60 text-[#F9F8F6] font-semibold text-[15px] inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap cursor-pointer"
                >
                  <Lock className="w-4 h-4" />
                  <span>
                    {submitting ? 'Verifying credentials…' : 'Sign In'}
                  </span>
                </button>
              </form>
            ) : (
              <form onSubmit={handleSignup} className="space-y-4">
                <div className="grid sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <label
                      htmlFor="signup-name"
                      className="block text-[14px] font-medium text-[#D4E4FF]"
                    >
                      Full Name
                    </label>
                    <input
                      id="signup-name"
                      type="text"
                      required
                      minLength={2}
                      value={signupName}
                      onChange={(e) => setSignupName(e.target.value)}
                      placeholder="User 11"
                      className="w-full h-11 px-3.5 rounded-[8px] bg-white/[0.06] border border-white/25 text-[15px] text-[#F9F8F6] placeholder:text-white/55 focus:bg-white/10 focus:border-[#10B981] focus:outline-none"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label
                      htmlFor="signup-roleid"
                      className="block text-[14px] font-medium text-[#D4E4FF]"
                    >
                      User ID (optional)
                    </label>
                    <input
                      id="signup-roleid"
                      type="text"
                      value={signupRoleId}
                      onChange={(e) => setSignupRoleId(e.target.value)}
                      placeholder="Auto (user-11)"
                      className="w-full h-11 px-3.5 rounded-[8px] bg-white/[0.06] border border-white/25 font-mono text-[14px] text-[#F9F8F6] placeholder:text-white/55 focus:bg-white/10 focus:border-[#10B981] focus:outline-none"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="signup-email"
                    className="block text-[14px] font-medium text-[#D4E4FF]"
                  >
                    Email Address
                  </label>
                  <input
                    id="signup-email"
                    type="email"
                    required
                    value={signupEmail}
                    onChange={(e) => setSignupEmail(e.target.value)}
                    placeholder="user11@gmail.com"
                    className="w-full h-11 px-3.5 rounded-[8px] bg-white/[0.06] border border-white/25 text-[15px] text-[#F9F8F6] placeholder:text-white/55 focus:bg-white/10 focus:border-[#10B981] focus:outline-none"
                  />
                </div>

                <div className="space-y-2">
                  <label
                    htmlFor="signup-password"
                    className="block text-[14px] font-medium text-[#D4E4FF]"
                  >
                    Password
                  </label>
                  <input
                    id="signup-password"
                    type="password"
                    required
                    minLength={8}
                    maxLength={32}
                    value={signupPassword}
                    onChange={(e) => setSignupPassword(e.target.value)}
                    placeholder="8–32 chars, A-z, 0-9, symbol"
                    className="w-full h-11 px-3.5 rounded-[8px] bg-white/[0.06] border border-white/25 text-[15px] text-[#F9F8F6] placeholder:text-white/55 focus:bg-white/10 focus:border-[#10B981] focus:outline-none"
                  />
                  <div className="grid grid-cols-2 gap-x-3 gap-y-1 pt-1 text-[12px]">
                    {getPasswordChecks(signupPassword).map((check) => (
                      <div
                        key={check.label}
                        className={`flex items-center gap-1.5 ${
                          check.ok ? 'text-[#10B981]' : 'text-[#D4E4FF]'
                        }`}
                      >
                        <Check
                          className={`w-3.5 h-3.5 shrink-0 ${
                            check.ok ? 'opacity-100' : 'opacity-35'
                          }`}
                        />
                        <span>{check.label}</span>
                      </div>
                    ))}
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full h-11 px-5 rounded-[6px] bg-[#10B981] hover:bg-[#059669] disabled:opacity-60 text-[#F9F8F6] font-semibold text-[15px] inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap cursor-pointer"
                >
                  <UserCheck className="w-4 h-4" />
                  <span>
                    {submitting ? 'Creating account…' : 'Create User Account'}
                  </span>
                </button>
              </form>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
