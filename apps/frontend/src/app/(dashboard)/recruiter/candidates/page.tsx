'use client';

import React, { useState, useMemo } from 'react';
import {
  Sparkles,
  MapPin,
  Briefcase,
  Check,
  X,
  RotateCcw,
  UserCheck,
  AlertTriangle,
  Users,
  Loader2,
  Bookmark,
  Mail,
  RefreshCw,
  ExternalLink,
  ChevronRight,
  Trash2,
  ArrowRight,
  Building2
} from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { usersApi, jobsApi } from '@swipex/api';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { QUERY_KEYS } from '@/hooks/queries';
import { useAuthStore } from '@/stores/auth-store';

interface AppliedJobInfo {
  jobId: string;
  jobTitle: string;
  applicationId: string;
  status?: string;
  atsScore?: number;
  appliedAt?: string;
}

interface CandidateProfile {
  id: string;
  name: string;
  headline?: string;
  title?: string;
  location?: string;
  experience?: string;
  matchScore?: number;
  skills?: string[];
  bio?: string;
  color?: string;
  initials?: string;
  email?: string;
  evaluationStatus?: 'active' | 'shortlist' | 'pass' | string;
  appliedJobs?: AppliedJobInfo[];
  primaryJob?: AppliedJobInfo;
}

export default function RecruiterCandidatesPage() {
  const user = useAuthStore((state) => state.user);
  const queryClient = useQueryClient();
  
  const [history, setHistory] = useState<string[]>([]);
  const [selectedCandidate, setSelectedCandidate] = useState<CandidateProfile | null>(null);
  const [pipelineCandidate, setPipelineCandidate] = useState<CandidateProfile | null>(null);
  const [selectedPipelineJobId, setSelectedPipelineJobId] = useState<string>('');
  const [actionLoading, setActionLoading] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // 1. Fetch Candidate Discovery Pool (Applicants for recruiter's jobs)
  const {
    data: candidateList,
    isLoading,
    isError,
    error,
    refetch,
  } = useQuery({
    queryKey: QUERY_KEYS.recruiterCandidates(user?.id),
    queryFn: () => usersApi.getCandidates(),
    staleTime: 60 * 1000,
  });

  // 2. Fetch Recruiter Jobs for Move-to-Pipeline Selector
  const { data: jobsData } = useQuery({
    queryKey: ['recruiter', 'jobs', user?.id],
    queryFn: () => jobsApi.getRecruiterJobs(),
    staleTime: 60 * 1000,
  });

  const recruiterJobs = Array.isArray(jobsData) ? jobsData : [];

  const candidates: CandidateProfile[] = useMemo(() => {
    return Array.isArray(candidateList) ? candidateList : [];
  }, [candidateList]);

  // Segregate based on real database evaluationStatus
  const activePool = useMemo(() => {
    return candidates.filter((c) => !c.evaluationStatus || c.evaluationStatus === 'active');
  }, [candidates]);

  const shortlisted = useMemo(() => {
    return candidates.filter((c) => c.evaluationStatus === 'shortlist');
  }, [candidates]);

  const passed = useMemo(() => {
    return candidates.filter((c) => c.evaluationStatus === 'pass');
  }, [candidates]);

  const currentCandidate = activePool[0] || null;

  // Handle Shortlist / Pass Action with optimistic cache mutation & database persistence
  const handleAction = async (action: 'shortlist' | 'pass') => {
    if (!currentCandidate || actionLoading) return;
    const targetCandidate = currentCandidate;
    setActionLoading(true);
    setErrorMsg(null);
    setSuccessMsg(null);

    // Optimistic UI cache update
    const previousData = queryClient.getQueryData(QUERY_KEYS.recruiterCandidates(user?.id));
    queryClient.setQueryData(QUERY_KEYS.recruiterCandidates(user?.id), (old: any) => {
      if (!Array.isArray(old)) return old;
      return old.map((c: any) => (c.id === targetCandidate.id ? { ...c, evaluationStatus: action } : c));
    });

    setHistory((prev) => [targetCandidate.id, ...prev]);

    try {
      await usersApi.recordCandidateAction({
        candidateId: targetCandidate.id,
        action: action,
        jobId: targetCandidate.primaryJob?.jobId
      });
      // Invalidate queries to ensure sync
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.recruiterCandidates(user?.id) });
      queryClient.invalidateQueries({ queryKey: ['analytics', 'recruiter'] });
    } catch (err: any) {
      console.error('Failed to record candidate action:', err);
      queryClient.setQueryData(QUERY_KEYS.recruiterCandidates(user?.id), previousData);
      setHistory((prev) => prev.filter((id) => id !== targetCandidate.id));
      setErrorMsg(err?.response?.data?.detail || 'Failed to save evaluation decision. Please try again.');
    } finally {
      setActionLoading(false);
    }
  };

  // Handle Undo with database persistence
  const handleUndo = async () => {
    if (history.length === 0 || actionLoading) return;
    const lastCandidateId = history[0];
    setActionLoading(true);
    setErrorMsg(null);
    setSuccessMsg(null);

    // Optimistic UI cache update
    const previousData = queryClient.getQueryData(QUERY_KEYS.recruiterCandidates(user?.id));
    queryClient.setQueryData(QUERY_KEYS.recruiterCandidates(user?.id), (old: any) => {
      if (!Array.isArray(old)) return old;
      return old.map((c: any) => (c.id === lastCandidateId ? { ...c, evaluationStatus: 'active' } : c));
    });

    setHistory((prev) => prev.slice(1));

    try {
      await usersApi.recordCandidateAction({
        candidateId: lastCandidateId,
        action: 'undo',
      });
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.recruiterCandidates(user?.id) });
      queryClient.invalidateQueries({ queryKey: ['analytics', 'recruiter'] });
    } catch (err: any) {
      console.error('Failed to undo candidate action:', err);
      queryClient.setQueryData(QUERY_KEYS.recruiterCandidates(user?.id), previousData);
      setHistory((prev) => [lastCandidateId, ...prev]);
      setErrorMsg('Failed to undo action on server.');
    } finally {
      setActionLoading(false);
    }
  };

  // Remove candidate from shortlist (move back to active)
  const handleRemoveShortlist = async (candidateId: string) => {
    setActionLoading(true);
    setErrorMsg(null);

    const previousData = queryClient.getQueryData(QUERY_KEYS.recruiterCandidates(user?.id));
    queryClient.setQueryData(QUERY_KEYS.recruiterCandidates(user?.id), (old: any) => {
      if (!Array.isArray(old)) return old;
      return old.map((c: any) => (c.id === candidateId ? { ...c, evaluationStatus: 'active' } : c));
    });

    try {
      await usersApi.recordCandidateAction({
        candidateId: candidateId,
        action: 'undo',
      });
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.recruiterCandidates(user?.id) });
      queryClient.invalidateQueries({ queryKey: ['analytics', 'recruiter'] });
      if (selectedCandidate && selectedCandidate.id === candidateId) {
        setSelectedCandidate(null);
      }
    } catch (err: any) {
      console.error('Failed to remove shortlist:', err);
      queryClient.setQueryData(QUERY_KEYS.recruiterCandidates(user?.id), previousData);
      setErrorMsg('Failed to update candidate on server.');
    } finally {
      setActionLoading(false);
    }
  };

  // Open Move To Pipeline Modal
  const handleOpenMoveToPipeline = (candidate: CandidateProfile) => {
    setPipelineCandidate(candidate);
    const defaultJobId = candidate.primaryJob?.jobId || (recruiterJobs.length > 0 ? String(recruiterJobs[0].id) : '');
    setSelectedPipelineJobId(defaultJobId);
  };

  // Confirm Move To Pipeline
  const handleConfirmMoveToPipeline = async () => {
    if (!pipelineCandidate || !selectedPipelineJobId) return;
    setActionLoading(true);
    setErrorMsg(null);

    try {
      await jobsApi.moveCandidateToPipeline({
        candidateId: pipelineCandidate.id,
        jobId: selectedPipelineJobId,
        notes: `Moved to pipeline from candidate discovery for position ${selectedPipelineJobId}`
      });

      await Promise.all([
        queryClient.invalidateQueries({ queryKey: QUERY_KEYS.recruiterCandidates(user?.id) }),
        queryClient.invalidateQueries({ queryKey: ['recruiter', 'pipeline'] }),
        queryClient.invalidateQueries({ queryKey: ['analytics', 'recruiter'] })
      ]);

      setSuccessMsg(`${pipelineCandidate.name} has been added to the hiring pipeline for the selected position.`);
      setPipelineCandidate(null);
      if (selectedCandidate && selectedCandidate.id === pipelineCandidate.id) {
        setSelectedCandidate(null);
      }
    } catch (err: any) {
      console.error('Failed to move candidate to pipeline:', err);
      setErrorMsg(err?.response?.data?.detail || 'Failed to move candidate to pipeline.');
    } finally {
      setActionLoading(false);
    }
  };

  return (
    <div className="max-w-7xl mx-auto space-y-6 pb-20 animate-in fade-in duration-200">
      {/* Header */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 border-b border-white/10 pb-5">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold flex items-center gap-3 tracking-tight text-[#F5FAFF]">
            <UserCheck className="w-7 h-7 text-primary" />
            Candidate Discovery
          </h1>
          <p className="text-[#66788A] text-sm mt-1">
            Evaluate candidate profiles and shortlist top engineering talent.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <div className="text-xs font-bold px-3 py-1.5 rounded-xl bg-primary/10 border border-primary/20 text-primary">
            {activePool.length} in Active Pool
          </div>
          <div className="text-xs font-bold px-3 py-1.5 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-400">
            {shortlisted.length} Shortlisted
          </div>
          <Button
            size="sm"
            variant="outline"
            onClick={() => refetch()}
            className="rounded-xl text-xs font-bold gap-1.5 border-[rgba(190,225,255,0.14)] cursor-pointer"
          >
            <RefreshCw className={cn("w-3.5 h-3.5", isLoading && "animate-spin")} /> Refresh
          </Button>
        </div>
      </div>

      {successMsg && (
        <div className="p-4 bg-emerald-500/10 border border-emerald-500/20 rounded-2xl text-xs text-emerald-400 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Check className="w-4 h-4 text-emerald-400" /> {successMsg}
          </div>
          <Button size="sm" variant="outline" onClick={() => setSuccessMsg(null)} className="h-7 text-xs rounded-lg">
            Dismiss
          </Button>
        </div>
      )}

      {errorMsg && (
        <div className="p-4 bg-destructive/10 border border-destructive/20 rounded-2xl text-xs text-destructive flex items-center justify-between">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4" /> {errorMsg}
          </div>
          <Button size="sm" variant="outline" onClick={() => setErrorMsg(null)} className="h-7 text-xs rounded-lg">
            Dismiss
          </Button>
        </div>
      )}

      {isError ? (
        <div className="p-8 border border-dashed rounded-3xl glass-1 border-destructive/30 text-center space-y-3">
          <AlertTriangle className="w-10 h-10 text-destructive mx-auto" />
          <h3 className="text-base font-bold text-[#F5FAFF]">Unable to connect to candidate directory</h3>
          <p className="text-xs text-[#66788A] max-w-sm mx-auto">
            Please ensure you have recruiter permissions and database connectivity.
          </p>
          <Button size="sm" variant="outline" onClick={() => refetch()} className="rounded-xl font-bold">
            Retry Connection
          </Button>
        </div>
      ) : isLoading ? (
        <div className="space-y-6 flex flex-col justify-center items-center h-[50vh]">
          <Loader2 className="w-8 h-8 text-primary animate-spin" />
          <p className="text-xs font-semibold text-[#66788A] animate-pulse">Loading verified candidate pool from database...</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          {/* Main Candidate Card / Empty State */}
          <div className="lg:col-span-8 space-y-6">
            {!currentCandidate ? (
              <div className="p-12 border border-dashed rounded-3xl glass-1 text-center space-y-4 max-w-lg mx-auto">
                <Users className="w-12 h-12 text-primary mx-auto opacity-50" />
                <h3 className="text-lg font-bold text-[#F5FAFF]">You have reviewed all available candidates</h3>
                <p className="text-xs text-[#66788A]">
                  {shortlisted.length > 0
                    ? `You shortlisted ${shortlisted.length} candidate${shortlisted.length === 1 ? '' : 's'}. You can move them into your job hiring pipeline from the Shortlisted panel on the right.`
                    : 'Check back soon as new candidate applications are received for your jobs.'}
                </p>
                {history.length > 0 && (
                  <Button size="sm" variant="outline" onClick={handleUndo} disabled={actionLoading} className="rounded-xl">
                    <RotateCcw className="w-3.5 h-3.5 mr-1.5" /> Undo Last Action
                  </Button>
                )}
              </div>
            ) : (
              <AnimatePresence mode="wait">
                <motion.div
                  key={currentCandidate.id}
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -10 }}
                  transition={{ duration: 0.2 }}
                  className="glass-2 border rounded-3xl p-6 sm:p-8 space-y-6 shadow-xl relative overflow-hidden"
                >
                  <div className="flex flex-col sm:flex-row items-center sm:items-start gap-6 border-b border-white/10 pb-6">
                    <div
                      className="w-20 h-20 rounded-2xl flex items-center justify-center text-white text-3xl font-bold shadow-md shrink-0"
                      style={{ backgroundColor: currentCandidate.color || '#1677A8' }}
                    >
                      {currentCandidate.initials || currentCandidate.name.substring(0, 2).toUpperCase()}
                    </div>

                    <div className="flex-1 text-center sm:text-left space-y-1">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <h2 className="text-2xl font-bold text-[#F5FAFF]">{currentCandidate.name}</h2>
                        {currentCandidate.matchScore !== undefined && currentCandidate.matchScore !== null && (
                          <span className="inline-block px-3 py-1 rounded-full text-xs font-black bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                            {currentCandidate.matchScore}% Match Index
                          </span>
                        )}
                      </div>
                      <p className="text-sm font-semibold text-primary">
                        {currentCandidate.headline || currentCandidate.title || 'Software Engineer'}
                      </p>

                      {/* Applied Jobs Association */}
                      {currentCandidate.appliedJobs && currentCandidate.appliedJobs.length > 0 && (
                        <div className="flex flex-wrap items-center justify-center sm:justify-start gap-1.5 pt-1">
                          <span className="text-[11px] font-bold text-[#66788A]">Applied for:</span>
                          {currentCandidate.appliedJobs.map((j, idx) => (
                            <span key={idx} className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-white/5 border border-white/10 text-[#F5FAFF]">
                              {j.jobTitle}
                            </span>
                          ))}
                        </div>
                      )}

                      <div className="flex flex-wrap justify-center sm:justify-start gap-3 text-xs text-[#66788A] pt-2">
                        <span className="flex items-center gap-1">
                          <MapPin className="w-3.5 h-3.5 text-primary" /> {currentCandidate.location || 'Remote'}
                        </span>
                        <span className="flex items-center gap-1">
                          <Briefcase className="w-3.5 h-3.5 text-primary" /> {currentCandidate.experience || '2+ Years Exp'}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Bio & Skills */}
                  <div className="space-y-4">
                    <h4 className="text-xs font-bold uppercase tracking-wider text-[#66788A]">About Candidate</h4>
                    <p className="text-sm text-[#F5FAFF]/90 leading-relaxed glass-1 p-4 rounded-2xl border">
                      {currentCandidate.bio || 'Experienced software professional specialized in full-stack web applications.'}
                    </p>

                    <h4 className="text-xs font-bold uppercase tracking-wider text-[#66788A] pt-2">Skills &amp; Technologies</h4>
                    <div className="flex flex-wrap gap-2">
                      {(currentCandidate.skills && currentCandidate.skills.length > 0
                        ? currentCandidate.skills
                        : ['React', 'TypeScript', 'Node.js', 'PostgreSQL']
                      ).map((s, idx) => (
                        <span key={idx} className="px-3 py-1 rounded-xl text-xs font-semibold glass-1 border text-[#BFE8FF]">
                          {s}
                        </span>
                      ))}
                    </div>
                  </div>

                  {/* Evaluation Actions */}
                  <div className="flex items-center justify-center gap-4 pt-4 border-t border-white/10">
                    <Button
                      onClick={handleUndo}
                      disabled={history.length === 0 || actionLoading}
                      variant="outline"
                      size="icon"
                      className="rounded-full w-12 h-12 border-[rgba(190,225,255,0.18)] hover:bg-white/5 cursor-pointer"
                      title="Undo"
                    >
                      <RotateCcw className="w-5 h-5" />
                    </Button>
                    <Button
                      onClick={() => handleAction('pass')}
                      disabled={actionLoading}
                      variant="destructive"
                      className="rounded-2xl px-6 h-12 font-bold shadow-md cursor-pointer"
                    >
                      <X className="w-5 h-5 mr-1.5" /> Pass
                    </Button>
                    <Button
                      onClick={() => handleAction('shortlist')}
                      disabled={actionLoading}
                      className="rounded-2xl px-8 h-12 font-bold shadow-lg bg-primary text-primary-foreground hover:bg-primary/90 cursor-pointer"
                    >
                      <Check className="w-5 h-5 mr-1.5" /> Shortlist Candidate
                    </Button>
                  </div>
                </motion.div>
              </AnimatePresence>
            )}
          </div>

          {/* Right: Shortlisted Candidates Sidebar (Database Driven) */}
          <div className="lg:col-span-4 space-y-4">
            <div className="flex items-center justify-between border-b border-white/10 pb-3">
              <h3 className="font-bold text-sm text-[#F5FAFF] flex items-center gap-2">
                <Bookmark className="w-4 h-4 text-emerald-400" /> Shortlisted Candidates ({shortlisted.length})
              </h3>
            </div>

            {shortlisted.length === 0 ? (
              <div className="p-6 border border-dashed rounded-2xl glass-1 text-center text-xs text-[#66788A]">
                Shortlisted candidates will persist here across your sessions.
              </div>
            ) : (
              <div className="space-y-3 max-h-[550px] overflow-y-auto pr-1">
                {shortlisted.map((c) => (
                  <div
                    key={c.id}
                    className="glass-1 border hover:border-emerald-500/40 rounded-2xl p-3.5 space-y-2 transition-all group relative"
                  >
                    <div className="flex items-center justify-between">
                      <h4
                        onClick={() => setSelectedCandidate(c)}
                        className="font-bold text-xs text-[#F5FAFF] group-hover:text-emerald-400 transition-colors cursor-pointer"
                      >
                        {c.name}
                      </h4>
                      {c.matchScore !== undefined && c.matchScore !== null && (
                        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                          {c.matchScore}%
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-[#66788A] truncate">{c.headline || 'Software Engineer'}</p>

                    {c.appliedJobs && c.appliedJobs.length > 0 && (
                      <div className="text-[10px] text-[#9BAFC2] truncate flex items-center gap-1">
                        <Briefcase className="w-3 h-3 text-[#66788A] shrink-0" />
                        <span className="truncate">{c.appliedJobs[0].jobTitle}</span>
                      </div>
                    )}

                    <div className="flex items-center justify-between pt-2 border-t border-white/5 gap-2">
                      <Button
                        size="sm"
                        variant="primary"
                        onClick={() => handleOpenMoveToPipeline(c)}
                        className="h-7 text-[11px] font-bold rounded-lg px-2.5 bg-primary/20 hover:bg-primary text-primary hover:text-primary-foreground border border-primary/30 flex-1 justify-center gap-1 cursor-pointer"
                      >
                        <ArrowRight className="w-3 h-3" /> Move to Pipeline
                      </Button>
                      <button
                        onClick={() => setSelectedCandidate(c)}
                        className="text-[10px] text-[#66788A] hover:text-[#F5FAFF] px-1 py-0.5"
                      >
                        Details
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* MOVE TO PIPELINE MODAL */}
      <AnimatePresence>
        {pipelineCandidate && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-xs">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="glass-2 border rounded-3xl max-w-md w-full p-6 shadow-2xl space-y-6 relative"
            >
              <button
                onClick={() => setPipelineCandidate(null)}
                className="absolute top-5 right-5 p-2 rounded-xl glass-1 text-[#66788A] hover:text-[#F5FAFF]"
              >
                <X className="w-4 h-4" />
              </button>

              <div className="space-y-1">
                <h3 className="text-lg font-bold text-[#F5FAFF] flex items-center gap-2">
                  <Sparkles className="w-5 h-5 text-primary" /> Move Candidate to Hiring Pipeline
                </h3>
                <p className="text-xs text-[#66788A]">
                  Select the open job posting to advance this candidate into your active recruitment pipeline.
                </p>
              </div>

              {/* Candidate Card Summary */}
              <div className="glass-1 p-3.5 rounded-2xl border flex items-center gap-3">
                <div
                  className="w-11 h-11 rounded-xl flex items-center justify-center text-white font-black text-sm shadow-xs shrink-0"
                  style={{ backgroundColor: pipelineCandidate.color || '#1677A8' }}
                >
                  {pipelineCandidate.initials || pipelineCandidate.name.substring(0, 2).toUpperCase()}
                </div>
                <div className="flex-1 min-w-0">
                  <h4 className="font-bold text-xs text-[#F5FAFF] truncate">{pipelineCandidate.name}</h4>
                  <p className="text-[11px] text-[#66788A] truncate">{pipelineCandidate.headline || 'Software Engineer'}</p>
                  <div className="flex items-center gap-2 mt-1 text-[10px]">
                    <span className="font-bold text-emerald-400">{pipelineCandidate.matchScore || 90}% Match</span>
                    <span className="text-[#66788A]">•</span>
                    <span className="text-primary font-semibold">Source: Recruiter Discovery</span>
                  </div>
                </div>
              </div>

              {/* Position Selector */}
              <div className="space-y-2">
                <label className="text-[11px] font-bold text-[#9BAFC2] uppercase tracking-wider block">
                  Select Position
                </label>
                {recruiterJobs.length === 0 ? (
                  <div className="p-3 rounded-xl glass-1 border border-destructive/30 text-xs text-destructive">
                    No active job positions found. Please create a position first.
                  </div>
                ) : (
                  <select
                    value={selectedPipelineJobId}
                    onChange={(e) => setSelectedPipelineJobId(e.target.value)}
                    className="w-full bg-background/90 border border-white/15 rounded-xl px-3.5 py-2.5 text-xs text-[#F5FAFF] font-semibold cursor-pointer focus:border-primary focus:outline-hidden"
                  >
                    {recruiterJobs.map((job: any) => (
                      <option key={job.id} value={job.id}>
                        {job.title} {job.location ? `(${job.location})` : ''}
                      </option>
                    ))}
                  </select>
                )}
              </div>

              {/* Action Buttons */}
              <div className="flex items-center justify-end gap-3 pt-3 border-t border-white/10">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setPipelineCandidate(null)}
                  className="rounded-xl text-xs font-bold"
                >
                  Cancel
                </Button>
                <Button
                  size="sm"
                  variant="primary"
                  onClick={handleConfirmMoveToPipeline}
                  disabled={actionLoading || !selectedPipelineJobId}
                  className="rounded-xl text-xs font-bold bg-primary text-primary-foreground hover:bg-primary/90 gap-1.5 cursor-pointer"
                >
                  {actionLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                  Add to Pipeline
                </Button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Shortlisted Candidate Details Modal */}
      <AnimatePresence>
        {selectedCandidate && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-xs">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="glass-2 border rounded-3xl max-w-lg w-full p-6 shadow-2xl space-y-6 relative max-h-[90vh] overflow-y-auto"
            >
              <button
                onClick={() => setSelectedCandidate(null)}
                className="absolute top-5 right-5 p-2 rounded-xl glass-1 text-[#66788A] hover:text-[#F5FAFF]"
              >
                <X className="w-4 h-4" />
              </button>

              <div className="flex items-center gap-4 border-b border-white/10 pb-5">
                <div
                  className="w-14 h-14 rounded-2xl flex items-center justify-center text-white font-black text-lg shadow-md shrink-0"
                  style={{ backgroundColor: selectedCandidate.color || '#1677A8' }}
                >
                  {selectedCandidate.initials || selectedCandidate.name.substring(0, 2).toUpperCase()}
                </div>
                <div>
                  <h3 className="text-xl font-bold text-[#F5FAFF]">{selectedCandidate.name}</h3>
                  <p className="text-xs text-[#66788A]">{selectedCandidate.headline || 'Software Engineer'}</p>
                  <div className="flex items-center gap-2 mt-1.5">
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                      SHORTLISTED
                    </span>
                    {selectedCandidate.matchScore !== undefined && selectedCandidate.matchScore !== null && (
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-primary/10 text-primary border border-primary/20">
                        {selectedCandidate.matchScore}% Match Index
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <div className="space-y-4 text-xs">
                {selectedCandidate.appliedJobs && selectedCandidate.appliedJobs.length > 0 && (
                  <div>
                    <span className="text-[#66788A] font-bold uppercase text-[10px]">Applied Positions</span>
                    <div className="flex flex-wrap gap-1.5 mt-1">
                      {selectedCandidate.appliedJobs.map((j, idx) => (
                        <span key={idx} className="px-2.5 py-1 rounded-lg glass-1 border text-[11px] font-semibold text-[#F5FAFF] flex items-center gap-1">
                          <Briefcase className="w-3 h-3 text-primary" /> {j.jobTitle}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-2 gap-3">
                  <div className="glass-1 p-3 rounded-2xl border">
                    <span className="text-[#66788A] block text-[10px] uppercase font-bold">Email</span>
                    <span className="font-semibold text-[#F5FAFF] truncate block mt-0.5">{selectedCandidate.email || 'candidate@swipex.io'}</span>
                  </div>
                  <div className="glass-1 p-3 rounded-2xl border">
                    <span className="text-[#66788A] block text-[10px] uppercase font-bold">Location</span>
                    <span className="font-semibold text-[#F5FAFF] block mt-0.5">{selectedCandidate.location || 'Remote'}</span>
                  </div>
                </div>

                {selectedCandidate.bio && (
                  <div>
                    <span className="text-[#66788A] font-bold uppercase text-[10px]">Candidate Bio</span>
                    <p className="text-[#9BAFC2] mt-0.5 leading-relaxed glass-1 p-3.5 rounded-2xl border">
                      {selectedCandidate.bio}
                    </p>
                  </div>
                )}

                {selectedCandidate.skills && selectedCandidate.skills.length > 0 && (
                  <div>
                    <span className="text-[#66788A] font-bold uppercase text-[10px]">Skills</span>
                    <div className="flex flex-wrap gap-1.5 mt-1">
                      {selectedCandidate.skills.map((s, idx) => (
                        <span key={idx} className="px-2.5 py-1 rounded-lg glass-1 text-[11px] font-semibold text-[#BFE8FF]">
                          {s}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between border-t border-white/10 pt-4 gap-3">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => handleRemoveShortlist(selectedCandidate.id)}
                  disabled={actionLoading}
                  className="rounded-xl text-xs font-bold text-rose-400 border-rose-500/30 hover:bg-rose-500/10 gap-1.5 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Remove Shortlist
                </Button>

                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={() => {
                      const cand = selectedCandidate;
                      setSelectedCandidate(null);
                      handleOpenMoveToPipeline(cand);
                    }}
                    className="rounded-xl text-xs font-bold bg-primary text-primary-foreground hover:bg-primary/90 gap-1 cursor-pointer"
                  >
                    <ArrowRight className="w-3.5 h-3.5" /> Move to Pipeline
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => setSelectedCandidate(null)} className="rounded-xl text-xs font-bold">
                    Close
                  </Button>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
