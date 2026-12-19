import React, { useState, useRef } from 'react';
import { useAuth } from '../../context/AuthContext';
import { Lock, KeyRound, Eye, EyeOff, AlertCircle, ShieldAlert, ArrowRight, LogOut } from 'lucide-react';
import { TipperTruckIcon } from '../common/TipperTruckIcon';
import { useModalMotion } from '../../utils/gsapMotion';

export const ForcePasswordChangeModal = () => {
  const { profile, changePassword, logout } = useAuth();
  const backdropRef = useRef(null);
  const panelRef = useRef(null);
  useModalMotion(backdropRef, panelRef, true);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [errorMsg, setErrorMsg] = useState(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const expiresDisplay = profile?.expires_at
    ? new Intl.DateTimeFormat('en-IN', {
        timeZone: 'Asia/Kolkata',
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: true
      }).format(new Date(profile.expires_at))
    : null;

  const handleSubmit = async (e) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!currentPassword.trim() || !newPassword.trim()) {
      setErrorMsg('Please enter your current temporary password and a new password.');
      return;
    }
    if (newPassword.trim().length < 6) {
      setErrorMsg('New password must be at least 6 characters long.');
      return;
    }
    if (newPassword.trim() === 'admin@123') {
      setErrorMsg('You must choose a new password different from the initial password (admin@123).');
      return;
    }
    if (newPassword.trim() !== confirmPassword.trim()) {
      setErrorMsg('New password and confirmation do not match.');
      return;
    }

    setIsSubmitting(true);
    const res = await changePassword(currentPassword.trim(), newPassword.trim());
    setIsSubmitting(false);

    if (!res.success) {
      setErrorMsg(res.error || 'Failed to update password.');
    }
  };

  return (
    <div ref={backdropRef} className="min-h-screen bg-[#F5F6FA] dark:bg-[#0B1120] flex flex-col items-center justify-center p-4 font-sans">
      <div ref={panelRef} className="w-full max-w-md bg-white dark:bg-[#131C31] border border-slate-200 dark:border-[#24324D] rounded-3xl p-6 sm:p-8 shadow-2xl space-y-5 relative overflow-hidden">
        <div className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-[#D7A52E] via-[#F07835] to-[#6555D9]" />

        <div className="flex items-center justify-between">
          <div className="flex items-center space-x-2.5">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-[#6555D9] to-[#3478E5] flex items-center justify-center text-white shadow-md">
              <TipperTruckIcon className="w-5 h-5" />
            </div>
            <div>
              <div className="text-sm font-black text-slate-900 dark:text-white">
                FLEET<span className="text-[#6555D9] dark:text-[#A599FF]">GATE</span>
              </div>
              <div className="text-[10px] font-bold text-[#D7A52E] uppercase tracking-wider">
                Temporary Admin · First Login
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={logout}
            className="px-3 py-1.5 rounded-xl text-xs font-bold bg-slate-100 hover:bg-rose-50 text-slate-600 hover:text-rose-600 dark:bg-[#1B2640] dark:text-slate-300 border border-slate-200 dark:border-[#24324D] flex items-center gap-1 cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Sign Out</span>
          </button>
        </div>

        <div className="p-3.5 rounded-2xl bg-[#D7A52E]/12 border border-[#D7A52E]/35 flex items-start space-x-2.5 text-xs text-slate-700 dark:text-slate-200">
          <ShieldAlert className="w-5 h-5 text-[#D7A52E] shrink-0 mt-0.5" />
          <div className="space-y-1">
            <p className="font-bold text-slate-900 dark:text-white">
              Password Change Required Before Access
            </p>
            <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
              Signed in as <span className="font-mono font-bold">{profile?.email}</span>. You must replace the initial password (<code className="font-mono font-bold">admin@123</code>) to activate your 168-hour Temporary Admin session.
            </p>
            {expiresDisplay && (
              <p className="text-[10px] font-mono font-bold text-[#A87D16] dark:text-[#F4CB62]">
                Access expires (IST): {expiresDisplay}
              </p>
            )}
          </div>
        </div>

        {errorMsg && (
          <div className="p-3 rounded-2xl bg-[#E34B3F]/10 border border-[#E34B3F]/40 text-[#C93B30] dark:text-[#FF857D] text-xs font-semibold flex items-start space-x-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{errorMsg}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-3.5 text-xs">
          <div>
            <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1 uppercase text-[11px] tracking-wider">
              Current Initial Password
            </label>
            <div className="relative">
              <KeyRound className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type={showPass ? 'text' : 'password'}
                required
                placeholder="admin@123"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                className="w-full pl-10 pr-10 py-2.5 rounded-xl border border-slate-300 dark:border-[#24324D] bg-slate-50 dark:bg-[#1B2640] text-slate-900 dark:text-white font-mono focus:outline-none focus:ring-2 focus:ring-[#6555D9]/40"
              />
              <button
                type="button"
                onClick={() => setShowPass(!showPass)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                {showPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <div>
            <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1 uppercase text-[11px] tracking-wider">
              New Password (Min 6 chars)
            </label>
            <div className="relative">
              <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type={showPass ? 'text' : 'password'}
                required
                minLength={6}
                placeholder="Enter strong new password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-slate-300 dark:border-[#24324D] bg-slate-50 dark:bg-[#1B2640] text-slate-900 dark:text-white font-mono focus:outline-none focus:ring-2 focus:ring-[#6555D9]/40"
              />
            </div>
          </div>

          <div>
            <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1 uppercase text-[11px] tracking-wider">
              Confirm New Password
            </label>
            <div className="relative">
              <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type={showPass ? 'text' : 'password'}
                required
                minLength={6}
                placeholder="Confirm new password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-slate-300 dark:border-[#24324D] bg-slate-50 dark:bg-[#1B2640] text-slate-900 dark:text-white font-mono focus:outline-none focus:ring-2 focus:ring-[#6555D9]/40"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={isSubmitting}
            className="w-full py-3 px-4 rounded-xl bg-gradient-to-r from-[#6555D9] to-[#3478E5] hover:opacity-95 text-white font-black text-xs uppercase tracking-wider shadow-lg transition cursor-pointer flex items-center justify-center space-x-2 disabled:opacity-50"
          >
            <span>{isSubmitting ? 'Updating Password...' : 'Update Password & Continue'}</span>
            <ArrowRight className="w-4 h-4 stroke-[3]" />
          </button>
        </form>
      </div>
    </div>
  );
};
