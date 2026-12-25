// src/components/auth/StaffLoginView.jsx
import React, { useState, useRef } from 'react';
import { useAuth } from '../../context/AuthContext';
import { useDashboardMotion } from '../../utils/gsapMotion';
import { TipperTruckIcon } from '../common/TipperTruckIcon';
import { ThemeToggle } from '../common/ThemeToggle';
import { 
  Shield, 
  Lock, 
  Mail, 
  Eye, 
  EyeOff, 
  ArrowRight, 
  AlertCircle, 
  CheckCircle2, 
  HelpCircle,
  X
} from 'lucide-react';

export const StaffLoginView = () => {
  const { login, authNotice, clearAuthNotice } = useAuth();
  const pageRef = useRef(null);
  useDashboardMotion(pageRef, []);

  const [emailOrId, setEmailOrId] = useState(() => {
    try {
      const saved = localStorage.getItem('fleetgate_remembered_email');
      if (saved && saved.toLowerCase().trim() !== 'admin@gmail.com') {
        return saved;
      }
      return 'staff@gmail.com';
    } catch {
      return 'staff@gmail.com';
    }
  });
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [errorMessage, setErrorMessage] = useState(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isForgotModalOpen, setIsForgotModalOpen] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setErrorMessage(null);
    clearAuthNotice?.();

    const cleanInput = emailOrId.trim();
    const cleanPass = password.trim();

    if (!cleanInput || !cleanPass) {
      setErrorMessage('Please enter both your authorized Staff ID / Email and password.');
      return;
    }

    if (rememberMe) {
      try {
        localStorage.setItem('fleetgate_remembered_email', cleanInput);
      } catch (_) {}
    }

    setIsSubmitting(true);
    const result = await login(cleanInput, cleanPass);
    setIsSubmitting(false);

    if (!result.success) {
      setErrorMessage(result.error || 'Authentication failed. Please check your credentials.');
    }
  };

  return (
    <div ref={pageRef} className="min-h-screen bg-[#F5F6FA] dark:bg-[#0B1120] flex flex-col justify-between items-center px-4 sm:px-6 py-8 relative transition-colors font-sans overflow-hidden">
      
      {/* Ambient background glow */}
      <div className="absolute top-1/3 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[550px] h-[400px] bg-gradient-to-tr from-[#6555D9]/15 via-[#3478E5]/10 to-[#12A89A]/10 blur-3xl pointer-events-none rounded-full" />

      {/* Top Navbar */}
      <div data-gsap-enter className="w-full max-w-5xl flex items-center justify-between pb-6 relative z-10">
        <div className="flex items-center space-x-3.5">
          <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-[#6555D9] to-[#3478E5] flex items-center justify-center text-white shadow-lg shadow-[#6555D9]/30 ring-2 ring-[#6555D9]/25">
            <TipperTruckIcon className="w-6 h-6" />
          </div>
          <div>
            <div className="flex items-center space-x-2">
              <span className="text-xl font-black tracking-tight text-slate-900 dark:text-white">
                FLEET<span className="text-[#6555D9] dark:text-[#A599FF]">GATE</span>
              </span>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-[#12A89A]/12 text-[#0E8378] dark:text-[#4AE0D2] border border-[#12A89A]/25">
                Secure
              </span>
            </div>
            <span className="block text-[11px] font-semibold text-slate-500 dark:text-slate-400">
              Intelligent Gate Logistics & Fleet Transit Control
            </span>
          </div>
        </div>

        <div className="flex items-center space-x-2">
          <ThemeToggle />
        </div>
      </div>

      {/* Main Login Card */}
      <div data-gsap-enter className="w-full max-w-md my-auto relative z-10">
        <div className="relative overflow-hidden bg-white/95 dark:bg-[#131C31]/95 backdrop-blur-xl border border-slate-200/90 dark:border-[#24324D] rounded-3xl p-6 sm:p-8 shadow-xl shadow-slate-200/50 dark:shadow-2xl dark:shadow-black/50 space-y-6">
          <div className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-[#6555D9] via-[#3478E5] to-[#12A89A]" />
          
          {/* Card Header */}
          <div className="text-center space-y-1.5">
            <div className="inline-flex items-center justify-center w-12 h-12 rounded-2xl bg-[#6555D9]/15 text-[#6555D9] dark:text-[#A599FF] border border-[#6555D9]/30 mb-2">
              <Lock className="w-6 h-6" />
            </div>
            <h2 className="text-xl sm:text-2xl font-black text-slate-900 dark:text-white tracking-tight">
              FleetGate Sign In
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 font-medium">
              Role-based access for Read-Only Users, Gate Staff, Permit Team &amp; Administrators.
            </p>
          </div>

          {/* Error Message Banner */}
          {(errorMessage || authNotice) && (
            <div className="p-3 rounded-2xl bg-[#E34B3F]/10 dark:bg-[#E34B3F]/18 border border-[#E34B3F]/40 text-[#C93B30] dark:text-[#FF857D] text-xs font-semibold flex items-start space-x-2 animate-shake">
              <AlertCircle className="w-4 h-4 text-[#E34B3F] shrink-0 mt-0.5" />
              <span>{errorMessage || authNotice}</span>
            </div>
          )}

          {/* Form */}
          <form onSubmit={handleSubmit} className="space-y-4 text-xs">
            
            {/* Field 1: User / Staff ID / Email */}
            <div>
              <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1.5 uppercase text-[11px] tracking-wider">
                Account ID / Registered Email
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-[#6555D9]/70 dark:text-[#A599FF] absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  required
                  autoComplete="username"
                  placeholder="e.g. staff@gmail.com"
                  value={emailOrId}
                  onChange={(e) => setEmailOrId(e.target.value)}
                  className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-slate-300 dark:border-[#24324D] bg-slate-50/70 dark:bg-[#1B2640] text-slate-900 dark:text-white placeholder-slate-400 text-xs font-medium focus:outline-none focus:ring-2 focus:ring-[#6555D9]/40 focus:border-[#6555D9] transition"
                />
              </div>
            </div>

            {/* Field 2: Password */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="font-bold text-slate-700 dark:text-slate-300 uppercase text-[11px] tracking-wider">
                  Password
                </label>
                <button
                  type="button"
                  onClick={() => setIsForgotModalOpen(true)}
                  className="text-[11px] font-bold text-[#6555D9] dark:text-[#A599FF] hover:underline cursor-pointer"
                >
                  Forgot password?
                </button>
              </div>
              <div className="relative">
                <Lock className="w-4 h-4 text-[#3478E5]/70 dark:text-[#7AB0FF] absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  autoFocus={Boolean(emailOrId)}
                  autoComplete="current-password"
                  placeholder="••••••••••••"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full pl-10 pr-10 py-2.5 rounded-xl border border-slate-300 dark:border-[#24324D] bg-slate-50/70 dark:bg-[#1B2640] text-slate-900 dark:text-white placeholder-slate-400 text-xs font-medium focus:outline-none focus:ring-2 focus:ring-[#6555D9]/40 focus:border-[#6555D9] transition"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition cursor-pointer"
                  title={showPassword ? 'Hide password' : 'Show password'}
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {/* Remember Me */}
            <div className="flex items-center justify-between pt-1">
              <label className="flex items-center space-x-2 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={rememberMe}
                  onChange={(e) => setRememberMe(e.target.checked)}
                  className="w-4 h-4 rounded text-[#6555D9] focus:ring-[#6555D9] border-slate-300 dark:border-[#24324D] cursor-pointer accent-[#6555D9]"
                />
                <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                  Remember this device
                </span>
              </label>
              <span className="text-[11px] font-semibold text-[#12A89A]">
                Encrypted Session
              </span>
            </div>

            {/* Submit Button */}
            <button
              type="submit"
              disabled={isSubmitting}
              data-gsap-btn
              className="w-full py-3 px-4 rounded-xl bg-gradient-to-r from-[#6555D9] to-[#3478E5] hover:opacity-95 active:scale-[0.99] text-white font-black text-xs uppercase tracking-wider shadow-lg shadow-[#6555D9]/25 transition cursor-pointer flex items-center justify-center space-x-2 disabled:opacity-50"
            >
              <span>{isSubmitting ? 'Authenticating Staff...' : 'Sign In to Gate System'}</span>
              <ArrowRight className="w-4 h-4 stroke-[3]" />
            </button>
          </form>

        </div>

        {/* Security Policy Badge */}
        <div className="mt-4 text-center">
          <div className="inline-flex items-center space-x-1.5 text-[11px] text-slate-500 dark:text-slate-400">
            <Shield className="w-3.5 h-3.5 text-emerald-500" />
            <span>Strict Role-Based Security: Staff accounts are provisioned exclusively by Administrators.</span>
          </div>
        </div>
      </div>

      {/* Footer */}
      <div className="w-full max-w-5xl text-center text-xs text-slate-400 dark:text-slate-500 pt-6 relative z-10">
        <p className="font-medium">FLEETGATE Enterprise &bull; Intelligent Gate Logistics & Fleet Transit Control &bull; v2.5</p>
      </div>

      {/* Forgot Password Modal */}
      {isForgotModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-sm animate-fadeIn">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl max-w-sm w-full p-6 shadow-2xl relative text-slate-900 dark:text-white">
            <div className="w-12 h-12 rounded-2xl bg-amber-100 dark:bg-amber-950/60 text-amber-600 flex items-center justify-center mx-auto mb-4">
              <HelpCircle className="w-6 h-6" />
            </div>
            <h3 className="text-base font-black text-center">Credential Recovery Notice</h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 text-center mt-2 leading-relaxed">
              In accordance with enterprise gate security protocols, password resets cannot be performed self-service. Please contact your <strong>System Administrator</strong> to reissue or reset your gate staff credentials.
            </p>
            <div className="mt-5">
              <button
                type="button"
                onClick={() => setIsForgotModalOpen(false)}
                className="w-full py-2.5 bg-slate-900 dark:bg-white text-white dark:text-slate-900 rounded-xl text-xs font-black transition cursor-pointer"
              >
                Understood
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
};
