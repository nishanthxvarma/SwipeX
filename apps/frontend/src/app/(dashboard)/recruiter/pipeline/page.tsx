'use client';

import React, { useState, useMemo } from 'react';
import {
  Users,
  Clock,
  Mail,
  Phone,
  MapPin,
  AlertTriangle,
  X,
  Loader2,
  FileText,
  ChevronRight,
  ArrowRight,
  CheckCircle2,
  Search,
  Filter,
  RefreshCw,
  Building2,
  Briefcase,
  ExternalLink,
  Ban,
  RotateCcw,
  Check,
  Award,
  Sparkles
} from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { jobsApi } from '@swipex/api';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { QUERY_KEYS } from '@/hooks/queries';
import { useAuthStore } from '@/stores/auth-store';

const STAGES = [
  { id: 'new', title: 'New Applicants', color: 'bg-primary', badgeColor: 'bg-primary/10 text-primary border border-primary/20', emptyMsg: 'No candidates in this stage.' },
  { id: 'screening', title: 'Screening', color: 'bg-amber-400', badgeColor: 'bg-amber-500/10 text-amber-400 border border-amber-500/20', emptyMsg: 'No candidates in this stage.' },
  { id: 'interview', title: 'Interviewing', color: 'bg-blue-400', badgeColor: 'bg-blue-500/10 text-[#7DD3FC] border border-blue-500/20', emptyMsg: 'No candidates in this stage.' },
  { id: 'offer', title: 'Offer Extended', color: 'bg-emerald-400', badgeColor: 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20', emptyMsg: 'No candidates in this stage.' },
  { id: 'hired', title: 'Hired', color: 'bg-[#BFE8FF]', badgeColor: 'bg-[#BFE8FF]/10 text-[#BFE8FF] border border-[rgba(190,225,255,0.2)]', emptyMsg: 'No candidates in this stage.' },
] as const;

type StageId = typeof STAGES[number]['id'];

interface CandidateApplicant {
  id: string;
  applicationId: string;
  candidateId?: string;
  name: string;
  roleApplied: string;
  jobTitle?: string;
  jobId?: string;
  company?: string;
  source?: string;
  stage: StageId | 'rejected';
  status: string;
  matchScore?: number | null;
  appliedDate: string;
  color?: string;
  initials?: string;
  email?: string;
  phone?: string;
  location?: string;
  headline?: string;
  bio?: string;
  skills?: string[];
  resumeUrl?: string;
  coverLetter?: string;
}

export default function RecruiterPipelinePage() {
  const user = useAuthStore((state) => state.user);
  const queryClient = useQueryClient();

  const [selectedJobId, setSelectedJobId] = useState<string>('all');
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [activeTab, setActiveTab] = useState<'pipeline' | 'rejected'>('pipeline');
  const [selectedCandidate, setSelectedCandidate] = useState<CandidateApplicant | null>(null);
  const [rejectDialogCandidate, setRejectDialogCandidate] = useState<CandidateApplicant | null>(null);
  const [rejectReason, setRejectReason] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isUpdatingStatus, setIsUpdatingStatus] = useState<boolean>(false);
  const [draggedCandidateId, setDraggedCandidateId] = useState<string | null>(null);

  // 1. Fetch Recruiter Jobs for Job Selector
  const { data: jobsData, isLoading: isLoadingJobs } = useQuery({
    queryKey: ['recruiter', 'jobs', user?.id],
    queryFn: () => jobsApi.getRecruiterJobs(),
    staleTime: 60 * 1000,
  });

  const recruiterJobs = Array.isArray(jobsData) ? jobsData : [];

  // 2. Fetch Pipeline Applications
  const {
    data: pipelineData,
    isLoading: isLoadingPipeline,
    isError,
    error,
    refetch,
  } = useQuery({
    queryKey: QUERY_KEYS.recruiterPipeline(user?.id, selectedJobId),
    queryFn: () => jobsApi.getRecruiterPipeline(selectedJobId === 'all' ? undefined : selectedJobId),
    staleTime: 60 * 1000,
  });

  const allCandidates: CandidateApplicant[] = useMemo(() => {
    return Array.isArray(pipelineData) ? pipelineData : [];
  }, [pipelineData]);

  // Filter by Search Query
  const filteredCandidates = useMemo(() => {
    if (!searchTerm.trim()) return allCandidates;
    const query = searchTerm.toLowerCase();
    return allCandidates.filter((c) =>
      c.name.toLowerCase().includes(query) ||
      (c.email && c.email.toLowerCase().includes(query)) ||
      c.roleApplied.toLowerCase().includes(query)
    );
  }, [allCandidates, searchTerm]);

  // Separate Active vs Rejected
  const activeCandidates = useMemo(() => {
    return filteredCandidates.filter((c) => c.stage !== 'rejected');
  }, [filteredCandidates]);

  const rejectedCandidates = useMemo(() => {
    return filteredCandidates.filter((c) => c.stage === 'rejected');
  }, [filteredCandidates]);

  // Stage counts (calculated from total filtered set)
  const stageCounts = useMemo(() => {
    const counts: Record<string, number> = {
      all: allCandidates.length,
      new: 0,
      screening: 0,
      interview: 0,
      offer: 0,
      hired: 0,
      rejected: 0,
    };
    allCandidates.forEach((c) => {
      if (counts[c.stage] !== undefined) {
        counts[c.stage]++;
      }
    });
    return counts;
  }, [allCandidates]);

  // Status Mutation Handler
  const handleMoveStage = async (id: string, newStage: StageId | 'rejected', reason?: string) => {
    setIsUpdatingStatus(true);
    setErrorMsg(null);

    // Optimistic UI update
    const prevData = queryClient.getQueryData(QUERY_KEYS.recruiterPipeline(user?.id, selectedJobId));
    queryClient.setQueryData(QUERY_KEYS.recruiterPipeline(user?.id, selectedJobId), (old: any) =>
      (old || []).map((c: any) => (c.id === id ? { ...c, stage: newStage, status: newStage } : c))
    );

    if (selectedCandidate && selectedCandidate.id === id) {
      setSelectedCandidate((prev) => (prev ? { ...prev, stage: newStage, status: newStage } : null));
    }

    try {
      await jobsApi.updateApplicationStatus(id, newStage, reason);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: QUERY_KEYS.recruiterPipeline(user?.id, selectedJobId) }),
        queryClient.invalidateQueries({ queryKey: ['analytics', 'recruiter'] })
      ]);
      if (rejectDialogCandidate) {
        setRejectDialogCandidate(null);
        setRejectReason('');
      }
    } catch (err: any) {
      console.error('Failed to update stage in database:', err);
      queryClient.setQueryData(QUERY_KEYS.recruiterPipeline(user?.id, selectedJobId), prevData);
      setErrorMsg(err?.response?.data?.detail || 'Failed to update candidate status on server.');
    } finally {
      setIsUpdatingStatus(false);
    }
  };

  // Drag and Drop Handlers
  const handleDragStart = (e: React.DragEvent, id: string) => {
    e.dataTransfer.setData('text/plain', id);
    setDraggedCandidateId(id);
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
  };

  const handleDropOnStage = (e: React.DragEvent, targetStage: StageId) => {
    e.preventDefault();
    const candidateId = e.dataTransfer.getData('text/plain') || draggedCandidateId;
    setDraggedCandidateId(null);
    if (!candidateId) return;

    const candidate = allCandidates.find((c) => c.id === candidateId);
    if (candidate && candidate.stage !== targetStage) {
      handleMoveStage(candidateId, targetStage);
    }
  };

  return (
    <div className="max-w-7xl mx-auto space-y-6 pb-20 animate-in fade-in duration-200">
      {/* Header */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 border-b border-white/10 pb-5">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold flex items-center gap-3 tracking-tight text-[#F5FAFF]">
            <Users className="w-7 h-7 text-primary" />
            Hiring Pipeline
          </h1>
          <p className="text-[#66788A] text-sm mt-1">
            Track candidates across each stage of your hiring pipeline in real-time.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="text-xs font-bold px-3 py-1.5 rounded-xl bg-primary/10 border border-primary/20 text-primary">
            {allCandidates.length} Total Candidates
          </div>
          <div className="text-[11px] font-semibold px-2.5 py-1 rounded-xl glass-1 border text-[#9BAFC2]">
            Applied: {allCandidates.filter((c) => c.source !== 'Recruiter Discovery').length}
          </div>
          <div className="text-[11px] font-semibold px-2.5 py-1 rounded-xl glass-1 border text-[#9BAFC2]">
            Discovery: {allCandidates.filter((c) => c.source === 'Recruiter Discovery').length}
          </div>
          <Button
            size="sm"
            variant="outline"
            onClick={() => refetch()}
            className="rounded-xl text-xs font-bold gap-1.5 border-[rgba(190,225,255,0.14)] cursor-pointer"
          >
            <RefreshCw className={cn("w-3.5 h-3.5", isLoadingPipeline && "animate-spin")} /> Refresh
          </Button>
        </div>
      </div>

      {/* Filter Bar: Job Selector, Search, Tab View */}
      <div className="flex flex-col lg:flex-row items-center justify-between gap-4 glass-1 p-4 rounded-3xl border">
        <div className="flex flex-col sm:flex-row items-center gap-3 w-full lg:w-auto">
          {/* Job Selector */}
          <div className="relative w-full sm:w-64">
            <Briefcase className="absolute left-3.5 top-3 w-4 h-4 text-[#66788A] pointer-events-none" />
            <select
              value={selectedJobId}
              onChange={(e) => setSelectedJobId(e.target.value)}
              className="w-full h-10 pl-10 pr-8 rounded-xl bg-background/80 border border-input text-xs font-semibold text-foreground focus:outline-none focus:ring-2 focus:ring-primary/20 appearance-none cursor-pointer"
            >
              <option value="all">All Jobs ({recruiterJobs.length} positions)</option>
              {recruiterJobs.map((job: any) => (
                <option key={job.id} value={job.id}>
                  {job.title} {job.location ? `(${job.location})` : ''}
                </option>
              ))}
            </select>
          </div>

          {/* Search Candidate */}
          <div className="relative w-full sm:w-64">
            <Search className="absolute left-3.5 top-3 w-4 h-4 text-[#66788A]" />
            <Input
              placeholder="Search candidate or title..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="pl-10 rounded-xl text-xs h-10"
            />
          </div>
        </div>

        {/* View Switcher: Active Pipeline vs Rejected */}
        <div className="flex items-center gap-1.5 w-full lg:w-auto">
          <button
            onClick={() => setActiveTab('pipeline')}
            className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all ${
              activeTab === 'pipeline'
                ? 'bg-primary text-primary-foreground shadow-xs'
                : 'glass-1 text-[#66788A] hover:text-[#F5FAFF]'
            }`}
          >
            Active Pipeline ({activeCandidates.length})
          </button>
          <button
            onClick={() => setActiveTab('rejected')}
            className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all ${
              activeTab === 'rejected'
                ? 'bg-rose-500/20 text-rose-400 border border-rose-500/30'
                : 'glass-1 text-[#66788A] hover:text-[#F5FAFF]'
            }`}
          >
            Rejected ({stageCounts.rejected})
          </button>
        </div>
      </div>

      {/* Stage Summary Ticker */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
        {STAGES.map((s) => (
          <div key={s.id} className="p-3 rounded-2xl glass-1 border flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className={cn('w-2 h-2 rounded-full', s.color)} />
              <span className="text-[11px] font-bold text-[#66788A] truncate">{s.title}</span>
            </div>
            <span className="text-xs font-black text-[#F5FAFF]">{stageCounts[s.id] || 0}</span>
          </div>
        ))}
        <div className="p-3 rounded-2xl glass-1 border flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-rose-500" />
            <span className="text-[11px] font-bold text-[#66788A] truncate">Rejected</span>
          </div>
          <span className="text-xs font-black text-rose-400">{stageCounts.rejected || 0}</span>
        </div>
      </div>

      {/* Error Banner */}
      {isError ? (
        <div className="p-8 border border-dashed rounded-3xl glass-1 border-destructive/30 text-center space-y-3">
          <AlertTriangle className="w-10 h-10 text-destructive mx-auto" />
          <h3 className="text-base font-bold text-[#F5FAFF]">Unable to load hiring pipeline</h3>
          <p className="text-xs text-[#66788A] max-w-sm mx-auto">
            Failed to connect to the applications database.
          </p>
          <Button size="sm" variant="outline" onClick={() => refetch()} className="rounded-xl font-bold">
            Retry Connection
          </Button>
        </div>
      ) : errorMsg ? (
        <div className="p-4 bg-destructive/10 border border-destructive/20 rounded-2xl text-xs text-destructive flex items-center justify-between">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4" /> {errorMsg}
          </div>
          <Button size="sm" variant="outline" onClick={() => setErrorMsg(null)}>
            Dismiss
          </Button>
        </div>
      ) : null}

      {/* ACTIVE KANBAN BOARD */}
      {activeTab === 'pipeline' && !isError && (
        <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-5 gap-4 items-start overflow-x-auto pb-4">
          {STAGES.map((stage) => {
            const stageCandidates = activeCandidates.filter((c) => c.stage === stage.id);

            return (
              <div
                key={stage.id}
                onDragOver={handleDragOver}
                onDrop={(e) => handleDropOnStage(e, stage.id)}
                className="glass-1 border rounded-3xl p-4 flex flex-col min-h-[580px] transition-colors"
              >
                {/* Stage Header */}
                <div className="flex items-center justify-between mb-4 pb-3 border-b border-white/10">
                  <div className="flex items-center gap-2">
                    <span className={cn('w-2.5 h-2.5 rounded-full', stage.color)} />
                    <h3 className="font-bold text-xs uppercase tracking-wider text-[#F5FAFF]">{stage.title}</h3>
                  </div>
                  <span className="text-xs font-bold px-2.5 py-0.5 rounded-full glass-2 border border-white/10 text-[#F5FAFF]">
                    {stageCandidates.length}
                  </span>
                </div>

                {/* Candidate Cards List */}
                <div className="space-y-3 flex-1 overflow-y-auto pr-1">
                  {isLoadingPipeline ? (
                    <div className="space-y-2">
                      {[1, 2].map((i) => (
                        <div key={i} className="h-28 rounded-2xl glass-2 border border-white/5 animate-pulse" />
                      ))}
                    </div>
                  ) : stageCandidates.length === 0 ? (
                    <div className="h-36 flex flex-col items-center justify-center border border-dashed border-white/10 rounded-2xl text-[11px] text-[#66788A] text-center p-4 space-y-1">
                      <Users className="w-5 h-5 opacity-30" />
                      <p>{stage.emptyMsg}</p>
                    </div>
                  ) : (
                    stageCandidates.map((cand) => (
                      <div
                        key={cand.id}
                        draggable
                        onDragStart={(e) => handleDragStart(e, cand.id)}
                        onClick={() => setSelectedCandidate(cand)}
                        className="glass-2 border rounded-2xl p-4 space-y-3 shadow-xs hover:border-primary/40 transition-all cursor-pointer group relative"
                      >
                        {/* Header: Name & Match Score */}
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-2.5">
                            <div
                              className="w-8 h-8 rounded-xl flex items-center justify-center text-white font-black text-xs shadow-xs shrink-0"
                              style={{ backgroundColor: cand.color || '#3B82F6' }}
                            >
                              {cand.initials || cand.name.substring(0, 2).toUpperCase()}
                            </div>
                            <div>
                              <h4 className="font-bold text-xs text-[#F5FAFF] group-hover:text-primary transition-colors line-clamp-1">
                                {cand.name}
                              </h4>
                              <p className="text-[10px] text-[#66788A] truncate">{cand.email}</p>
                            </div>
                          </div>

                          {cand.matchScore !== null && cand.matchScore !== undefined && (
                            <span className="text-[10px] font-black px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 shrink-0">
                              {cand.matchScore}%
                            </span>
                          )}
                        </div>

                        {/* Role Applied & Source */}
                        <div className="flex items-center justify-between gap-1.5 text-[11px] font-semibold text-[#9BAFC2]">
                          <div className="flex items-center gap-1.5 truncate">
                            <Briefcase className="w-3 h-3 text-[#66788A] shrink-0" />
                            <span className="truncate">{cand.roleApplied}</span>
                          </div>
                          {cand.source && (
                            <span className={cn(
                              "text-[9px] font-bold px-1.5 py-0.5 rounded-md shrink-0",
                              cand.source === 'Recruiter Discovery'
                                ? "bg-purple-500/15 text-purple-300 border border-purple-500/25"
                                : "bg-primary/10 text-primary border border-primary/20"
                            )}>
                              {cand.source === 'Recruiter Discovery' ? 'Discovery' : 'Applied'}
                            </span>
                          )}
                        </div>

                        {/* Footer Details & Move To Dropdown */}
                        <div className="flex items-center justify-between text-[10px] text-[#66788A] pt-2 border-t border-white/5">
                          <span className="flex items-center gap-1">
                            <Clock className="w-3 h-3 text-[#66788A]" /> {cand.appliedDate}
                          </span>

                          <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                            {/* Accessible Quick Stage Select */}
                            <select
                              value={cand.stage}
                              onChange={(e) => {
                                const val = e.target.value;
                                if (val === 'rejected') {
                                  setRejectDialogCandidate(cand);
                                } else {
                                  handleMoveStage(cand.id, val as StageId);
                                }
                              }}
                              className="text-[10px] font-bold bg-background/80 border border-white/10 rounded-lg px-1.5 py-0.5 text-foreground cursor-pointer"
                            >
                              <option value="new">New</option>
                              <option value="screening">Screening</option>
                              <option value="interview">Interview</option>
                              <option value="offer">Offer</option>
                              <option value="hired">Hired</option>
                              <option value="rejected">Reject</option>
                            </select>
                          </div>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* REJECTED APPLICANTS VIEW */}
      {activeTab === 'rejected' && !isError && (
        <div className="glass-1 border rounded-3xl overflow-hidden shadow-xs">
          <div className="p-5 border-b flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <Ban className="w-5 h-5 text-rose-400" />
              <h3 className="font-bold text-base text-[#F5FAFF]">Rejected Candidates</h3>
            </div>
            <span className="text-xs text-[#66788A] font-semibold">{rejectedCandidates.length} applicants</span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b glass-1/30 text-[#66788A] text-xs font-bold uppercase tracking-wider">
                  <th className="py-4 px-6">Candidate</th>
                  <th className="py-4 px-6">Role Applied</th>
                  <th className="py-4 px-6">Applied Date</th>
                  <th className="py-4 px-6">Status</th>
                  <th className="py-4 px-6 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y text-sm">
                {rejectedCandidates.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-12 text-center text-[#66788A] text-xs font-semibold">
                      <CheckCircle2 className="w-8 h-8 mx-auto mb-2 opacity-30 text-emerald-400" />
                      No rejected candidates found.
                    </td>
                  </tr>
                ) : (
                  rejectedCandidates.map((cand) => (
                    <tr key={cand.id} className="hover:glass-1/20 transition-colors">
                      <td className="py-4 px-6 font-semibold">
                        <div className="flex items-center gap-3">
                          <div
                            className="w-8 h-8 rounded-xl flex items-center justify-center text-white font-bold text-xs"
                            style={{ backgroundColor: cand.color || '#EF4444' }}
                          >
                            {cand.initials || cand.name.substring(0, 2).toUpperCase()}
                          </div>
                          <div>
                            <p className="font-bold text-[#F5FAFF]">{cand.name}</p>
                            <p className="text-xs text-[#66788A]">{cand.email}</p>
                          </div>
                        </div>
                      </td>

                      <td className="py-4 px-6 text-xs text-[#9BAFC2] font-semibold">{cand.roleApplied}</td>
                      <td className="py-4 px-6 text-xs text-[#66788A]">{cand.appliedDate}</td>
                      <td className="py-4 px-6">
                        <span className="text-xs font-bold px-2.5 py-1 rounded-full bg-rose-500/10 text-rose-400 border border-rose-500/20">
                          REJECTED
                        </span>
                      </td>

                      <td className="py-4 px-6 text-right">
                        <div className="flex items-center justify-end gap-2">
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => setSelectedCandidate(cand)}
                            className="h-8 px-2.5 rounded-xl text-xs font-semibold"
                          >
                            Details
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => handleMoveStage(cand.id, 'screening')}
                            className="h-8 rounded-xl text-xs font-bold text-primary border-primary/30 hover:bg-primary/10 gap-1"
                          >
                            <RotateCcw className="w-3 h-3" /> Reopen in Screening
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* CANDIDATE DETAIL MODAL */}
      <AnimatePresence>
        {selectedCandidate && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-xs">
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

              {/* Profile Header */}
              <div className="flex items-center gap-4 border-b border-white/10 pb-5">
                <div
                  className="w-14 h-14 rounded-2xl flex items-center justify-center text-white font-black text-lg shadow-md shrink-0"
                  style={{ backgroundColor: selectedCandidate.color || '#3B82F6' }}
                >
                  {selectedCandidate.initials || selectedCandidate.name.substring(0, 2).toUpperCase()}
                </div>
                <div>
                  <h3 className="text-xl font-bold text-[#F5FAFF]">{selectedCandidate.name}</h3>
                  <p className="text-xs text-[#66788A]">{selectedCandidate.roleApplied}</p>
                  <div className="flex items-center gap-2 mt-2">
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-primary/10 text-primary border border-primary/20 uppercase">
                      Stage: {selectedCandidate.stage}
                    </span>
                    {selectedCandidate.matchScore !== null && selectedCandidate.matchScore !== undefined && (
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                        {selectedCandidate.matchScore}% Match Index
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {/* Candidate Info Grid */}
              <div className="space-y-4 text-xs">
                <div className="grid grid-cols-2 gap-3">
                  <div className="glass-1 p-3 rounded-2xl border">
                    <span className="text-[#66788A] block text-[10px] uppercase font-bold">Email</span>
                    <span className="font-semibold text-[#F5FAFF] truncate block mt-0.5">{selectedCandidate.email || 'applicant@swipex.io'}</span>
                  </div>
                  <div className="glass-1 p-3 rounded-2xl border">
                    <span className="text-[#66788A] block text-[10px] uppercase font-bold">Applied Date</span>
                    <span className="font-semibold text-[#F5FAFF] block mt-0.5">{selectedCandidate.appliedDate}</span>
                  </div>
                </div>

                {selectedCandidate.headline && (
                  <div>
                    <span className="text-[#66788A] font-bold uppercase text-[10px]">Headline</span>
                    <p className="font-semibold text-[#F5FAFF] mt-0.5">{selectedCandidate.headline}</p>
                  </div>
                )}

                {selectedCandidate.bio && (
                  <div>
                    <span className="text-[#66788A] font-bold uppercase text-[10px]">Candidate Bio</span>
                    <p className="text-[#9BAFC2] mt-0.5 leading-relaxed">{selectedCandidate.bio}</p>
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

                {selectedCandidate.coverLetter && (
                  <div className="space-y-1.5">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-[#66788A]">Application Notes / Cover Letter</span>
                    <p className="text-xs text-[#F5FAFF]/90 glass-1 p-3.5 rounded-2xl border leading-relaxed">
                      {selectedCandidate.coverLetter}
                    </p>
                  </div>
                )}

                {selectedCandidate.resumeUrl && (
                  <div className="pt-1">
                    <a
                      href={selectedCandidate.resumeUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-2 text-xs font-bold text-primary hover:underline"
                    >
                      <FileText className="w-4 h-4" /> View Submitted Resume
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>
                )}

                {/* Stage Progression Controls */}
                <div className="space-y-2 pt-2 border-t border-white/10">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-[#66788A]">Advance Candidate Stage</span>
                  <div className="grid grid-cols-5 gap-1.5">
                    {STAGES.map((s) => {
                      const isCurrent = selectedCandidate.stage === s.id;
                      return (
                        <button
                          key={s.id}
                          disabled={isUpdatingStatus}
                          onClick={() => handleMoveStage(selectedCandidate.id, s.id)}
                          className={cn(
                            'py-2 px-1 text-[10px] font-bold rounded-xl transition-all border text-center cursor-pointer',
                            isCurrent
                              ? 'bg-primary text-primary-foreground border-primary shadow-xs'
                              : 'glass-1 text-[#66788A] hover:text-[#F5FAFF] hover:border-white/20'
                          )}
                        >
                          {s.title.split(' ')[0]}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Modal Footer Actions */}
              <div className="flex items-center justify-between border-t border-white/10 pt-4">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setRejectDialogCandidate(selectedCandidate)}
                  className="rounded-xl text-xs font-bold text-rose-400 border-rose-500/30 hover:bg-rose-500/10 gap-1"
                >
                  <Ban className="w-3.5 h-3.5" /> Reject Application
                </Button>

                <Button variant="outline" size="sm" onClick={() => setSelectedCandidate(null)} className="rounded-xl text-xs font-bold">
                  Close
                </Button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* REJECT CONFIRMATION MODAL */}
      <AnimatePresence>
        {rejectDialogCandidate && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-xs">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="glass-2 border rounded-3xl max-w-md w-full p-6 shadow-2xl space-y-5"
            >
              <div className="flex items-center gap-3">
                <div className="p-3 rounded-2xl bg-rose-500/10 text-rose-400 border border-rose-500/20">
                  <Ban className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-lg font-bold text-[#F5FAFF]">Reject Application</h3>
                  <p className="text-xs text-[#66788A]">{rejectDialogCandidate.name} • {rejectDialogCandidate.roleApplied}</p>
                </div>
              </div>

              <p className="text-xs text-[#9BAFC2] leading-relaxed">
                Are you sure you want to reject this candidate? They will be removed from the active hiring pipeline and notified of the status change.
              </p>

              <div className="space-y-1.5">
                <label className="text-[11px] font-bold text-[#66788A] uppercase">Rejection Reason / Note (Optional)</label>
                <Input
                  placeholder="e.g. Profile does not meet current requirements..."
                  value={rejectReason}
                  onChange={(e) => setRejectReason(e.target.value)}
                  className="rounded-xl text-xs"
                />
              </div>

              <div className="flex items-center justify-end gap-3 border-t border-white/10 pt-4">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setRejectDialogCandidate(null);
                    setRejectReason('');
                  }}
                  disabled={isUpdatingStatus}
                  className="rounded-xl text-xs font-bold"
                >
                  Cancel
                </Button>

                <Button
                  size="sm"
                  onClick={() => handleMoveStage(rejectDialogCandidate.id, 'rejected', rejectReason)}
                  disabled={isUpdatingStatus}
                  className="bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-xs font-bold"
                >
                  {isUpdatingStatus && <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />}
                  Confirm Rejection
                </Button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
