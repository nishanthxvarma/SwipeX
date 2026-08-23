'use client';

import React, { useState, useEffect, useCallback, Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { motion, AnimatePresence } from 'framer-motion';
import { 
  Users, Search, Shield, CheckCircle2, AlertOctagon, Loader2, AlertTriangle,
  Building2, ShieldCheck, Clock, XCircle, Eye, RefreshCw, Briefcase, Mail, Calendar,
  Activity, Check, X, UserCheck, AlertCircle
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { usersApi } from '@swipex/api';
import { useAuthStore } from '@/stores/auth-store';
import { cn } from '@/lib/utils';

interface RecruiterRecord {
  id: string;
  name?: string;
  company: string;
  email: string;
  status: 'VERIFIED' | 'PENDING' | 'SUSPENDED';
  isVerified: boolean;
  isActive: boolean;
  postsQuota: number;
  activeJobs: number;
  totalJobs?: number;
  applicationsReceived?: number;
  joined?: string;
}

function AdminUsersContent() {
  const searchParams = useSearchParams();
  const initialRoleParam = searchParams.get('role');

  const currentUser = useAuthStore((state) => state.user);

  const [searchTerm, setSearchTerm] = useState('');
  const [roleFilter, setRoleFilter] = useState<'ALL' | 'JOB_SEEKER' | 'RECRUITER' | 'ADMIN'>(() => {
    if (initialRoleParam?.toUpperCase() === 'RECRUITER') return 'RECRUITER';
    if (initialRoleParam?.toUpperCase() === 'JOB_SEEKER') return 'JOB_SEEKER';
    if (initialRoleParam?.toUpperCase() === 'ADMIN') return 'ADMIN';
    return 'ALL';
  });

  const [users, setUsers] = useState<any[]>([]);
  const [recruiters, setRecruiters] = useState<RecruiterRecord[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Detail Modal & Action Dialog State
  const [selectedUser, setSelectedUser] = useState<any | null>(null);
  const [confirmDialog, setConfirmDialog] = useState<{
    type: 'SUSPEND' | 'ACTIVATE' | 'VERIFY' | 'REJECT';
    target: any;
    reason?: string;
  } | null>(null);
  const [isProcessingAction, setIsProcessingAction] = useState(false);
  const [rejectReason, setRejectReason] = useState('');

  const loadData = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const [usersData, recruitersData] = await Promise.all([
        usersApi.listAllUsers(),
        usersApi.getAdminRecruiters()
      ]);
      setUsers(Array.isArray(usersData) ? usersData : []);
      setRecruiters(Array.isArray(recruitersData) ? recruitersData : []);
    } catch (err: any) {
      console.error(err);
      setError('Failed to load user governance data from database.');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Actions
  const handleExecuteAction = async () => {
    if (!confirmDialog) return;
    const { type, target } = confirmDialog;
    setIsProcessingAction(true);

    try {
      if (type === 'SUSPEND' || type === 'ACTIVATE') {
        const nextStatus = type === 'ACTIVATE' ? 'ACTIVE' : 'SUSPENDED';
        await usersApi.updateUserStatus(target.id, nextStatus);

        // Update local state
        setUsers(prev => prev.map(u => u.id === target.id ? { ...u, status: nextStatus, isActive: nextStatus === 'ACTIVE' } : u));
        setRecruiters(prev => prev.map(r => r.id === target.id ? { 
          ...r, 
          isActive: nextStatus === 'ACTIVE', 
          status: nextStatus === 'ACTIVE' ? (r.isVerified ? 'VERIFIED' : 'PENDING') : 'SUSPENDED' 
        } : r));

        if (selectedUser?.id === target.id) {
          setSelectedUser((prev: any) => prev ? { ...prev, status: nextStatus, isActive: nextStatus === 'ACTIVE' } : null);
        }
      } else if (type === 'VERIFY') {
        await usersApi.verifyRecruiter(target.id, true);

        setRecruiters(prev => prev.map(r => r.id === target.id ? { ...r, isVerified: true, status: 'VERIFIED' } : r));
        setUsers(prev => prev.map(u => u.id === target.id ? { ...u, isVerified: true } : u));

        if (selectedUser?.id === target.id) {
          setSelectedUser((prev: any) => prev ? { ...prev, isVerified: true, status: 'VERIFIED' } : null);
        }
      } else if (type === 'REJECT') {
        await usersApi.rejectRecruiter(target.id, rejectReason || 'Verification credentials did not meet guidelines.');

        setRecruiters(prev => prev.map(r => r.id === target.id ? { ...r, isVerified: false, status: 'PENDING' } : r));
        setUsers(prev => prev.map(u => u.id === target.id ? { ...u, isVerified: false } : u));

        if (selectedUser?.id === target.id) {
          setSelectedUser((prev: any) => prev ? { ...prev, isVerified: false } : null);
        }
      }
      setConfirmDialog(null);
      setRejectReason('');
    } catch (err: any) {
      console.error('Failed to execute admin action:', err);
      alert(err.response?.data?.detail || 'Action failed. Please try again.');
    } finally {
      setIsProcessingAction(false);
    }
  };

  // Recruiter Quick Toggle
  const handleQuickVerifyToggle = async (rec: RecruiterRecord) => {
    if (rec.status === 'VERIFIED') {
      setConfirmDialog({ type: 'REJECT', target: rec });
    } else {
      setConfirmDialog({ type: 'VERIFY', target: rec });
    }
  };

  // Filtered Users List
  const filteredUsers = users.filter(user => {
    const query = searchTerm.toLowerCase();
    const matchesSearch = 
      user.name?.toLowerCase().includes(query) || 
      user.email?.toLowerCase().includes(query) ||
      (user.company && user.company.toLowerCase().includes(query));
    
    if (roleFilter === 'ALL') return matchesSearch;
    return matchesSearch && user.role === roleFilter;
  });

  // Filtered Recruiters List
  const filteredRecruiters = recruiters.filter(rec => {
    const query = searchTerm.toLowerCase();
    return (
      (rec.name && rec.name.toLowerCase().includes(query)) ||
      rec.email?.toLowerCase().includes(query) ||
      rec.company?.toLowerCase().includes(query)
    );
  });

  // Recruiter Counts
  const verifiedRecruitersCount = recruiters.filter(r => r.status === 'VERIFIED').length;
  const pendingRecruitersCount = recruiters.filter(r => r.status === 'PENDING').length;
  const suspendedRecruitersCount = recruiters.filter(r => r.status === 'SUSPENDED' || !r.isActive).length;

  const isCurrentAdmin = (targetId?: string, targetEmail?: string) => {
    return targetId === currentUser?.id || targetEmail === currentUser?.email;
  };

  if (isLoading) {
    return (
      <div className="space-y-6 flex flex-col justify-center items-center h-[50vh]">
        <Loader2 className="w-8 h-8 text-primary animate-spin" />
        <p className="text-xs font-bold text-[#66788A] animate-pulse">Loading user governance directory from database...</p>
      </div>
    );
  }

  if (error) {
    return (
      <div className="space-y-6 flex flex-col justify-center items-center h-[50vh] text-center p-6 border border-dashed rounded-3xl bg-destructive/5 border-destructive/20">
        <AlertTriangle className="w-10 h-10 text-destructive mb-2" />
        <h3 className="font-bold text-lg">Connection Failure</h3>
        <p className="text-xs text-[#66788A] max-w-sm mb-4">{error}</p>
        <Button onClick={loadData} className="rounded-xl font-bold">Retry</Button>
      </div>
    );
  }

  return (
    <div className="space-y-6 pb-12">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b pb-5">
        <div>
          <h1 className="text-3xl font-extrabold tracking-tight">User Directory &amp; Governance</h1>
          <p className="text-[#66788A] text-sm mt-1">
            Manage candidates, recruiters, and platform administrators.
          </p>
        </div>

        <Button 
          variant="outline" 
          size="sm" 
          onClick={loadData}
          className="rounded-xl text-xs font-bold gap-2 self-start sm:self-auto border-[rgba(190,225,255,0.14)]"
        >
          <RefreshCw className={cn("w-3.5 h-3.5", isLoading && "animate-spin")} /> Refresh Directory
        </Button>
      </div>

      {/* Search & Role Segmented Controls */}
      <div className="flex flex-col md:flex-row items-center justify-between gap-4 glass-1 p-4 rounded-3xl border">
        <div className="relative w-full md:w-80">
          <Search className="absolute left-3.5 top-3 w-4 h-4 text-[#66788A]" />
          <Input
            placeholder="Search name, email, company..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="pl-10 rounded-xl"
          />
        </div>

        <div className="flex items-center gap-1.5 w-full md:w-auto overflow-x-auto pb-1 md:pb-0">
          {(['ALL', 'JOB_SEEKER', 'RECRUITER', 'ADMIN'] as const).map((r) => {
            const label = r === 'ALL' ? 'ALL ROLES' : r === 'JOB_SEEKER' ? 'JOB SEEKER' : r;
            const isActive = roleFilter === r;
            return (
              <button
                key={r}
                onClick={() => setRoleFilter(r)}
                className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all shrink-0 ${
                  isActive
                    ? 'bg-primary text-primary-foreground shadow-xs'
                    : 'glass-1 text-[#66788A] hover:text-[#F5FAFF]'
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>
      </div>

      {/* RECRUITER VIEW */}
      {roleFilter === 'RECRUITER' ? (
        <div className="space-y-6">
          {/* Recruiter Metrics */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="p-5 rounded-3xl glass-1 border flex flex-col justify-between space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-[#66788A] uppercase">Verified Recruiters</span>
                <ShieldCheck className="w-4 h-4 text-emerald-400" />
              </div>
              <h3 className="text-3xl font-black text-emerald-400">{verifiedRecruitersCount}</h3>
            </div>

            <div className="p-5 rounded-3xl glass-1 border flex flex-col justify-between space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-[#66788A] uppercase">Pending Verifications</span>
                <Clock className="w-4 h-4 text-[#7DD3FC]" />
              </div>
              <h3 className="text-3xl font-black text-[#7DD3FC]">{pendingRecruitersCount}</h3>
            </div>

            <div className="p-5 rounded-3xl glass-1 border flex flex-col justify-between space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-[#66788A] uppercase">Total Recruiters</span>
                <Building2 className="w-4 h-4 text-[#F5FAFF]" />
              </div>
              <h3 className="text-3xl font-black text-[#F5FAFF]">{recruiters.length}</h3>
            </div>

            <div className="p-5 rounded-3xl glass-1 border flex flex-col justify-between space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-[#66788A] uppercase">Suspended Recruiters</span>
                <AlertOctagon className="w-4 h-4 text-rose-400" />
              </div>
              <h3 className="text-3xl font-black text-rose-400">{suspendedRecruitersCount}</h3>
            </div>
          </div>

          {/* Recruiter Table */}
          <div className="glass-1 border rounded-3xl overflow-hidden shadow-xs">
            <div className="p-5 border-b flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <Building2 className="w-5 h-5 text-primary" />
                <h3 className="font-bold text-base text-[#F5FAFF]">Registered Recruiters</h3>
              </div>
              <span className="text-xs text-[#66788A] font-semibold">{filteredRecruiters.length} accounts</span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b glass-1/30 text-[#66788A] text-xs font-bold uppercase tracking-wider">
                    <th className="py-4 px-6">Recruiter</th>
                    <th className="py-4 px-6">Company</th>
                    <th className="py-4 px-6">Accreditation</th>
                    <th className="py-4 px-6">Account Status</th>
                    <th className="py-4 px-6">Jobs &amp; Quota</th>
                    <th className="py-4 px-6 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y text-sm">
                  {filteredRecruiters.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-12 text-center text-[#66788A] text-xs font-semibold">
                        <Building2 className="w-8 h-8 mx-auto mb-2 opacity-30" />
                        {searchTerm ? 'No recruiters match your search.' : 'No recruiters found.'}
                      </td>
                    </tr>
                  ) : filteredRecruiters.map((rec) => {
                    const isVerified = rec.status === 'VERIFIED';
                    const isPending = rec.status === 'PENDING';
                    const isSuspended = rec.status === 'SUSPENDED' || !rec.isActive;

                    return (
                      <tr key={rec.id} className="hover:glass-1/20 transition-colors">
                        <td className="py-4 px-6 font-semibold">
                          <div className="flex items-center gap-3">
                            <div className="w-9 h-9 rounded-full bg-[#7DD3FC]/10 text-[#7DD3FC] flex items-center justify-center font-bold text-xs">
                              {(rec.name || rec.email || 'R').substring(0, 2).toUpperCase()}
                            </div>
                            <div>
                              <p className="font-bold text-[#F5FAFF]">{rec.name || rec.email.split('@')[0]}</p>
                              <p className="text-xs text-[#66788A]">{rec.email}</p>
                            </div>
                          </div>
                        </td>

                        <td className="py-4 px-6">
                          <div className="flex items-center gap-2">
                            <Building2 className="w-3.5 h-3.5 text-[#66788A]" />
                            <span className="text-xs font-semibold text-[#F5FAFF]">{rec.company || 'Not Specified'}</span>
                          </div>
                        </td>

                        <td className="py-4 px-6">
                          <span className={`text-xs font-bold px-2.5 py-1 rounded-full inline-flex items-center gap-1.5 ${
                            isVerified ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20' :
                            isPending ? 'bg-amber-500/10 text-amber-400 border border-amber-500/20' :
                            'bg-rose-500/10 text-rose-400 border border-rose-500/20'
                          }`}>
                            {isVerified ? <ShieldCheck className="w-3.5 h-3.5" /> : <Clock className="w-3.5 h-3.5" />}
                            {rec.status}
                          </span>
                        </td>

                        <td className="py-4 px-6">
                          <span className={`text-xs font-bold px-2.5 py-1 rounded-full inline-flex items-center gap-1 ${
                            !isSuspended ? 'bg-emerald-500/10 text-emerald-400' : 'bg-rose-500/10 text-rose-400'
                          }`}>
                            {!isSuspended ? <CheckCircle2 className="w-3 h-3" /> : <AlertOctagon className="w-3 h-3" />}
                            {!isSuspended ? 'ACTIVE' : 'SUSPENDED'}
                          </span>
                        </td>

                        <td className="py-4 px-6 text-xs text-[#66788A]">
                          <span className="font-bold text-[#F5FAFF]">{rec.activeJobs ?? 0}</span> active jobs • Quota: {rec.postsQuota ?? 25}
                        </td>

                        <td className="py-4 px-6 text-right">
                          <div className="flex items-center justify-end gap-2">
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => setSelectedUser({ ...rec, role: 'RECRUITER' })}
                              className="h-8 px-2.5 rounded-xl text-xs font-semibold"
                            >
                              <Eye className="w-3.5 h-3.5 mr-1" /> Details
                            </Button>

                            {isPending && (
                              <>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() => setConfirmDialog({ type: 'VERIFY', target: rec })}
                                  className="h-8 rounded-xl text-xs font-bold text-emerald-400 border-emerald-500/30 hover:bg-emerald-500/10"
                                >
                                  <Check className="w-3.5 h-3.5 mr-1" /> Approve
                                </Button>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() => setConfirmDialog({ type: 'REJECT', target: rec })}
                                  className="h-8 rounded-xl text-xs font-bold text-rose-400 border-rose-500/30 hover:bg-rose-500/10"
                                >
                                  <X className="w-3.5 h-3.5 mr-1" /> Reject
                                </Button>
                              </>
                            )}

                            {isVerified && (
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => setConfirmDialog({ type: 'REJECT', target: rec })}
                                className="h-8 rounded-xl text-xs font-semibold text-[#66788A] hover:text-amber-400 hover:border-amber-500/30"
                              >
                                Revoke
                              </Button>
                            )}

                            {!isCurrentAdmin(rec.id, rec.email) && (
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => setConfirmDialog({ 
                                  type: isSuspended ? 'ACTIVATE' : 'SUSPEND', 
                                  target: rec 
                                })}
                                className={`h-8 rounded-xl text-xs font-semibold ${
                                  !isSuspended 
                                    ? 'text-rose-400 hover:bg-rose-500/10 border-rose-500/30' 
                                    : 'text-emerald-400 hover:bg-emerald-500/10 border-emerald-500/30'
                                }`}
                              >
                                {!isSuspended ? 'Suspend' : 'Activate'}
                              </Button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : (
        /* ALL / JOB SEEKER / ADMIN TABLE VIEW */
        <div className="glass-1 border rounded-3xl overflow-hidden shadow-xs">
          <div className="p-5 border-b flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <Users className="w-5 h-5 text-primary" />
              <h3 className="font-bold text-base text-[#F5FAFF]">
                {roleFilter === 'JOB_SEEKER' ? 'Job Seekers' : roleFilter === 'ADMIN' ? 'Platform Administrators' : 'All Platform Users'}
              </h3>
            </div>
            <span className="text-xs text-[#66788A] font-semibold">{filteredUsers.length} accounts</span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b glass-1/30 text-[#66788A] text-xs font-bold uppercase tracking-wider">
                  <th className="py-4 px-6">User</th>
                  <th className="py-4 px-6">Role</th>
                  <th className="py-4 px-6">Status</th>
                  <th className="py-4 px-6">Joined</th>
                  <th className="py-4 px-6">Activity Count</th>
                  <th className="py-4 px-6 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y text-sm">
                {filteredUsers.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-12 text-center text-[#66788A] text-xs font-semibold">
                      <Users className="w-8 h-8 mx-auto mb-2 opacity-30" />
                      {roleFilter === 'JOB_SEEKER' 
                        ? (searchTerm ? 'No job seekers match your search.' : 'No job seekers found.')
                        : (searchTerm ? 'No users match your search.' : 'No users found.')}
                    </td>
                  </tr>
                ) : filteredUsers.map((u) => {
                  const isCurrent = isCurrentAdmin(u.id, u.email);
                  const isSuspended = u.status === 'SUSPENDED' || !u.isActive;

                  return (
                    <tr key={u.id} className="hover:glass-1/20 transition-colors">
                      <td className="py-4 px-6 font-semibold">
                        <div className="flex items-center gap-3">
                          <div className="w-9 h-9 rounded-full bg-primary/10 text-primary flex items-center justify-center font-bold text-xs">
                            {(u.name || u.email || 'U').substring(0, 2).toUpperCase()}
                          </div>
                          <div>
                            <p className="font-bold text-[#F5FAFF] flex items-center gap-2">
                              {u.name}
                              {isCurrent && (
                                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-primary/20 text-primary border border-primary/30">
                                  You
                                </span>
                              )}
                            </p>
                            <p className="text-xs text-[#66788A]">{u.email}</p>
                          </div>
                        </div>
                      </td>

                      <td className="py-4 px-6">
                        <span className={`text-xs font-extrabold px-3 py-1 rounded-full ${
                          u.role === 'ADMIN' ? 'bg-[#BFE8FF]/10 text-[#7DD3FC] border border-[rgba(190,225,255,0.14)]' :
                          u.role === 'RECRUITER' ? 'bg-[#7DD3FC]/10 text-[#2563EB] border border-blue-500/20' :
                          'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20'
                        }`}>
                          {u.role?.replace('_', ' ')}
                        </span>
                      </td>

                      <td className="py-4 px-6">
                        <span className={`text-xs font-bold px-2.5 py-1 rounded-full inline-flex items-center gap-1 ${
                          !isSuspended ? 'bg-emerald-500/10 text-emerald-400' : 'bg-rose-500/10 text-rose-400'
                        }`}>
                          {!isSuspended ? <CheckCircle2 className="w-3 h-3" /> : <AlertOctagon className="w-3 h-3" />}
                          {!isSuspended ? 'ACTIVE' : 'SUSPENDED'}
                        </span>
                      </td>

                      <td className="py-4 px-6 text-xs text-[#66788A] font-medium">{u.joined}</td>
                      <td className="py-4 px-6 text-xs font-bold">{u.applications ?? u.activityCount ?? 0} events</td>

                      <td className="py-4 px-6 text-right">
                        <div className="flex items-center justify-end gap-2">
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => setSelectedUser(u)}
                            className="h-8 px-2.5 rounded-xl text-xs font-semibold"
                          >
                            <Eye className="w-3.5 h-3.5 mr-1" /> Details
                          </Button>

                          {!isCurrent ? (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => setConfirmDialog({
                                type: !isSuspended ? 'SUSPEND' : 'ACTIVATE',
                                target: u
                              })}
                              className={`h-8 rounded-xl text-xs font-semibold ${
                                !isSuspended 
                                  ? 'text-rose-400 hover:bg-rose-500/10 border-rose-500/30' 
                                  : 'text-emerald-400 hover:bg-emerald-500/10 border-emerald-500/30'
                              }`}
                            >
                              {!isSuspended ? 'Suspend' : 'Activate'}
                            </Button>
                          ) : (
                            <span className="text-[11px] text-[#66788A] italic px-2">Protected</span>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* USER DETAIL MODAL */}
      <AnimatePresence>
        {selectedUser && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-xs">
            <motion.div 
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="glass-2 border rounded-3xl max-w-lg w-full p-6 shadow-2xl space-y-6 relative max-h-[90vh] overflow-y-auto"
            >
              <button 
                onClick={() => setSelectedUser(null)}
                className="absolute top-5 right-5 p-2 rounded-xl glass-1 text-[#66788A] hover:text-[#F5FAFF]"
              >
                <X className="w-4 h-4" />
              </button>

              <div className="flex items-center gap-4 border-b border-white/10 pb-5">
                <div className="w-14 h-14 rounded-2xl bg-primary/10 text-primary flex items-center justify-center font-black text-lg border border-primary/20">
                  {(selectedUser.name || selectedUser.email || 'U').substring(0, 2).toUpperCase()}
                </div>
                <div>
                  <h3 className="text-xl font-bold text-[#F5FAFF]">{selectedUser.name || 'User Profile'}</h3>
                  <p className="text-xs text-[#66788A]">{selectedUser.email}</p>
                  <div className="flex items-center gap-2 mt-2">
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-primary/10 text-primary border border-primary/20">
                      {selectedUser.role}
                    </span>
                    <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                      selectedUser.status === 'ACTIVE' || selectedUser.isActive ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20' : 'bg-rose-500/10 text-rose-400 border border-rose-500/20'
                    }`}>
                      {selectedUser.status || (selectedUser.isActive ? 'ACTIVE' : 'SUSPENDED')}
                    </span>
                  </div>
                </div>
              </div>

              {/* Specific Content by Role */}
              <div className="space-y-4 text-xs">
                {selectedUser.role === 'JOB_SEEKER' && (
                  <>
                    {selectedUser.headline && (
                      <div>
                        <span className="text-[#66788A] font-bold uppercase text-[10px]">Headline</span>
                        <p className="font-semibold text-[#F5FAFF] mt-0.5">{selectedUser.headline}</p>
                      </div>
                    )}
                    {selectedUser.bio && (
                      <div>
                        <span className="text-[#66788A] font-bold uppercase text-[10px]">Bio</span>
                        <p className="text-[#9BAFC2] mt-0.5 leading-relaxed">{selectedUser.bio}</p>
                      </div>
                    )}
                    {selectedUser.skills && selectedUser.skills.length > 0 && (
                      <div>
                        <span className="text-[#66788A] font-bold uppercase text-[10px]">Skills</span>
                        <div className="flex flex-wrap gap-1.5 mt-1">
                          {selectedUser.skills.map((s: string, idx: number) => (
                            <span key={idx} className="px-2.5 py-1 rounded-lg glass-1 text-[11px] font-semibold text-[#BFE8FF]">
                              {s}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}
                    <div className="grid grid-cols-2 gap-3 pt-2">
                      <div className="p-3 rounded-2xl glass-1 border">
                        <span className="text-[#66788A] text-[10px] font-bold uppercase">Applications</span>
                        <p className="text-base font-bold text-[#F5FAFF] mt-1">{selectedUser.applications ?? 0} submitted</p>
                      </div>
                      <div className="p-3 rounded-2xl glass-1 border">
                        <span className="text-[#66788A] text-[10px] font-bold uppercase">Joined Date</span>
                        <p className="text-base font-bold text-[#F5FAFF] mt-1">{selectedUser.joined || 'Recent'}</p>
                      </div>
                    </div>
                  </>
                )}

                {selectedUser.role === 'RECRUITER' && (
                  <>
                    <div className="grid grid-cols-2 gap-3">
                      <div className="p-3 rounded-2xl glass-1 border">
                        <span className="text-[#66788A] text-[10px] font-bold uppercase">Company</span>
                        <p className="text-sm font-bold text-[#F5FAFF] mt-1">{selectedUser.company || 'Not Specified'}</p>
                      </div>
                      <div className="p-3 rounded-2xl glass-1 border">
                        <span className="text-[#66788A] text-[10px] font-bold uppercase">Accreditation</span>
                        <p className="text-sm font-bold text-emerald-400 mt-1">{selectedUser.isVerified ? 'VERIFIED' : 'PENDING'}</p>
                      </div>
                    </div>
                    <div className="grid grid-cols-3 gap-3">
                      <div className="p-3 rounded-2xl glass-1 border">
                        <span className="text-[#66788A] text-[10px] font-bold uppercase">Active Jobs</span>
                        <p className="text-base font-bold text-[#F5FAFF] mt-1">{selectedUser.activeJobs ?? 0}</p>
                      </div>
                      <div className="p-3 rounded-2xl glass-1 border">
                        <span className="text-[#66788A] text-[10px] font-bold uppercase">Total Posted</span>
                        <p className="text-base font-bold text-[#F5FAFF] mt-1">{selectedUser.totalJobs ?? selectedUser.activeJobs ?? 0}</p>
                      </div>
                      <div className="p-3 rounded-2xl glass-1 border">
                        <span className="text-[#66788A] text-[10px] font-bold uppercase">Quota</span>
                        <p className="text-base font-bold text-[#7DD3FC] mt-1">{selectedUser.postsQuota ?? 25}</p>
                      </div>
                    </div>
                  </>
                )}

                {selectedUser.role === 'ADMIN' && (
                  <div className="p-4 rounded-2xl glass-1 border space-y-2">
                    <span className="text-[#66788A] text-[10px] font-bold uppercase">Governance Level</span>
                    <p className="text-sm font-bold text-[#7DD3FC]">Full Platform Administrator</p>
                    <p className="text-xs text-[#66788A]">Authorized to review accreditations, audit logs, and account statuses.</p>
                  </div>
                )}
              </div>

              {/* Action Buttons in Modal */}
              <div className="flex items-center justify-end gap-3 border-t border-white/10 pt-4">
                <Button variant="outline" size="sm" onClick={() => setSelectedUser(null)} className="rounded-xl text-xs font-bold">
                  Close
                </Button>
                {!isCurrentAdmin(selectedUser.id, selectedUser.email) && (
                  <Button 
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      const isSuspended = selectedUser.status === 'SUSPENDED' || !selectedUser.isActive;
                      setConfirmDialog({
                        type: isSuspended ? 'ACTIVATE' : 'SUSPEND',
                        target: selectedUser
                      });
                    }}
                    className={`rounded-xl text-xs font-bold ${
                      selectedUser.status === 'ACTIVE' || selectedUser.isActive
                        ? 'text-rose-400 border-rose-500/30 hover:bg-rose-500/10'
                        : 'text-emerald-400 border-emerald-500/30 hover:bg-emerald-500/10'
                    }`}
                  >
                    {selectedUser.status === 'ACTIVE' || selectedUser.isActive ? 'Suspend Account' : 'Activate Account'}
                  </Button>
                )}
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* ACTION CONFIRMATION MODAL */}
      <AnimatePresence>
        {confirmDialog && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-xs">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="glass-2 border rounded-3xl max-w-md w-full p-6 shadow-2xl space-y-5"
            >
              <div className="flex items-center gap-3">
                <div className={`p-3 rounded-2xl ${
                  confirmDialog.type === 'SUSPEND' || confirmDialog.type === 'REJECT'
                    ? 'bg-rose-500/10 text-rose-400 border border-rose-500/20'
                    : 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20'
                }`}>
                  {confirmDialog.type === 'SUSPEND' ? <AlertOctagon className="w-5 h-5" /> :
                   confirmDialog.type === 'REJECT' ? <XCircle className="w-5 h-5" /> :
                   <CheckCircle2 className="w-5 h-5" />}
                </div>
                <div>
                  <h3 className="text-lg font-bold text-[#F5FAFF]">
                    {confirmDialog.type === 'SUSPEND' ? 'Suspend Account' :
                     confirmDialog.type === 'ACTIVATE' ? 'Activate Account' :
                     confirmDialog.type === 'VERIFY' ? 'Approve Recruiter' : 'Reject Recruiter'}
                  </h3>
                  <p className="text-xs text-[#66788A]">{confirmDialog.target.name || confirmDialog.target.email}</p>
                </div>
              </div>

              <p className="text-xs text-[#9BAFC2] leading-relaxed">
                {confirmDialog.type === 'SUSPEND' 
                  ? 'Suspending this account will immediately revoke access to all protected features across SwipeX. An audit event and notification will be recorded.'
                  : confirmDialog.type === 'ACTIVATE'
                  ? 'Activating this account will restore full access for this user.'
                  : confirmDialog.type === 'VERIFY'
                  ? 'Approving this recruiter will verify their company credentials and permit them to publish live position postings.'
                  : 'Rejecting this verification request will record an audit trail and notify the recruiter.'}
              </p>

              {confirmDialog.type === 'REJECT' && (
                <div className="space-y-1.5">
                  <label className="text-[11px] font-bold text-[#66788A] uppercase">Rejection Reason (Optional)</label>
                  <Input
                    placeholder="e.g. Incomplete corporate verification documents..."
                    value={rejectReason}
                    onChange={(e) => setRejectReason(e.target.value)}
                    className="rounded-xl text-xs"
                  />
                </div>
              )}

              <div className="flex items-center justify-end gap-3 border-t border-white/10 pt-4">
                <Button 
                  variant="outline" 
                  size="sm" 
                  onClick={() => setConfirmDialog(null)}
                  disabled={isProcessingAction}
                  className="rounded-xl text-xs font-bold"
                >
                  Cancel
                </Button>

                <Button
                  size="sm"
                  onClick={handleExecuteAction}
                  disabled={isProcessingAction}
                  className={`rounded-xl text-xs font-bold ${
                    confirmDialog.type === 'SUSPEND' || confirmDialog.type === 'REJECT'
                      ? 'bg-rose-600 hover:bg-rose-700 text-white'
                      : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                  }`}
                >
                  {isProcessingAction && <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />}
                  Confirm {confirmDialog.type}
                </Button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}

export default function AdminUsersPage() {
  return (
    <Suspense fallback={
      <div className="space-y-6 flex flex-col justify-center items-center h-[50vh]">
        <Loader2 className="w-8 h-8 text-primary animate-spin" />
        <p className="text-xs font-bold text-[#66788A]">Loading User Directory...</p>
      </div>
    }>
      <AdminUsersContent />
    </Suspense>
  );
}
