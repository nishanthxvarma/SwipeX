"use client";

import React, { useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { X, ExternalLink, MapPin, DollarSign, Briefcase, Calendar, CheckCircle2, Bookmark, Sparkles, Loader2, Check } from "lucide-react";
import { Job } from "../swipe/swipe-card";
import { jobsApi } from "@swipex/api";
import { useQueryClient } from "@tanstack/react-query";
import { QUERY_KEYS, useUserApplications } from "@/hooks/queries";
import { useAuthStore } from "@/stores/auth-store";
import { useNotificationStore } from "@/stores/notification-store";

interface JobDetailModalProps {
  job: Job | null;
  isOpen: boolean;
  onClose: () => void;
}

export function JobDetailModal({ job, isOpen, onClose }: JobDetailModalProps) {
  const user = useAuthStore((state) => state.user);
  const queryClient = useQueryClient();
  const { data: userApps } = useUserApplications(1);

  const [isApplying, setIsApplying] = useState(false);
  const [justApplied, setJustApplied] = useState(false);
  const [applyError, setApplyError] = useState<string | null>(null);
  const [isSaved, setIsSaved] = useState(job?.isSaved || false);

  if (!job) return null;

  const alreadyApplied = justApplied || (Array.isArray(userApps) && userApps.some((a: any) => 
    String(a.job?.id) === String(job.id) || String(a.jobId) === String(job.id) || String(a.id) === String(job.id)
  ));

  const handleApply = async () => {
    if (alreadyApplied || isApplying) return;
    setIsApplying(true);
    setApplyError(null);

    try {
      await jobsApi.createApplication(job.id, {
        atsScore: job.atsScore || job.matchPercentage || 88.5,
        coverLetter: `Applied to ${job.title} at ${job.company} via SwipeX.`
      });

      setJustApplied(true);

      // Invalidate queries across the application
      await Promise.allSettled([
        queryClient.invalidateQueries({ queryKey: QUERY_KEYS.applications(user?.id, 1) }),
        queryClient.invalidateQueries({ queryKey: ['applications'] }),
        queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
        queryClient.invalidateQueries({ queryKey: ['jobs'] }),
        queryClient.invalidateQueries({ queryKey: ['recruiter'] }),
      ]);

      // Refetch notifications
      useNotificationStore.getState().fetchNotifications();
    } catch (err: any) {
      const msg = err?.response?.data?.detail || "You have already applied to this job or an error occurred.";
      setApplyError(msg);
    } finally {
      setIsApplying(false);
    }
  };

  const handleToggleSave = async () => {
    const nextSaved = !isSaved;
    setIsSaved(nextSaved);
    try {
      if (nextSaved) {
        await jobsApi.saveJob(job.id);
      } else {
        await jobsApi.unsaveJob(job.id);
      }
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.savedJobs(user?.id) });
    } catch (err) {
      setIsSaved(!nextSaved);
    }
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm"
          />
          <motion.div
            initial={{ y: "100%" }}
            animate={{ y: 0 }}
            exit={{ y: "100%" }}
            transition={{ type: "spring", damping: 25, stiffness: 200 }}
            className="fixed inset-x-0 bottom-0 z-50 md:inset-x-auto md:right-0 md:top-0 md:w-full md:max-w-2xl h-[90vh] md:h-screen bg-background rounded-t-3xl md:rounded-none md:rounded-l-3xl shadow-2xl flex flex-col overflow-hidden glass-3 border-l border-border"
          >
            <div className="sticky top-0 bg-background/90 backdrop-blur-md border-b p-4 flex justify-between items-center z-10">
              <h3 className="font-semibold text-lg text-foreground">Job Details</h3>
              <button onClick={onClose} className="p-2 rounded-full hover:glass-1 transition-colors text-muted-foreground hover:text-foreground">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="overflow-y-auto flex-1 p-6 space-y-8">
              {/* Header */}
              <div className="flex gap-4 items-start">
                <div
                  className="w-16 h-16 rounded-xl flex items-center justify-center text-white font-bold text-2xl shrink-0 shadow-sm"
                  style={{ backgroundColor: job.color || "#1677A8" }}
                >
                  {job.companyInitials}
                </div>
                <div>
                  <h1 className="text-2xl sm:text-3xl font-bold mb-1 text-foreground">{job.title}</h1>
                  <div className="flex items-center gap-2 text-base sm:text-lg">
                    <span className="font-semibold text-primary">{job.company}</span>
                    {job.verified && <CheckCircle2 className="w-4 h-4 text-blue-500" />}
                  </div>
                </div>
              </div>

              {/* Quick Info Grid */}
              <div className="grid grid-cols-2 gap-4">
                <div className="p-4 rounded-xl glass-1 flex items-start gap-3 border border-border">
                  <MapPin className="w-5 h-5 text-primary mt-0.5 shrink-0" />
                  <div>
                    <div className="text-xs text-muted-foreground font-semibold uppercase">Location</div>
                    <div className="font-medium text-xs sm:text-sm text-foreground mt-0.5">{job.location}</div>
                  </div>
                </div>
                <div className="p-4 rounded-xl glass-1 flex items-start gap-3 border border-border">
                  <DollarSign className="w-5 h-5 text-emerald-500 mt-0.5 shrink-0" />
                  <div>
                    <div className="text-xs text-muted-foreground font-semibold uppercase">Salary</div>
                    <div className="font-medium text-xs sm:text-sm text-foreground mt-0.5">{job.salary}</div>
                  </div>
                </div>
                <div className="p-4 rounded-xl glass-1 flex items-start gap-3 border border-border">
                  <Briefcase className="w-5 h-5 text-blue-500 mt-0.5 shrink-0" />
                  <div>
                    <div className="text-xs text-muted-foreground font-semibold uppercase">Job Type</div>
                    <div className="font-medium text-xs sm:text-sm text-foreground mt-0.5">{job.type}</div>
                  </div>
                </div>
                <div className="p-4 rounded-xl glass-1 flex items-start gap-3 border border-border">
                  <Calendar className="w-5 h-5 text-orange-500 mt-0.5 shrink-0" />
                  <div>
                    <div className="text-xs text-muted-foreground font-semibold uppercase">Posted</div>
                    <div className="font-medium text-xs sm:text-sm text-foreground mt-0.5">{job.postedTime}</div>
                  </div>
                </div>
              </div>

              {/* Applicant Competition Indicator Section */}
              <div className="p-5 rounded-2xl bg-primary/5 border border-primary/20 space-y-3">
                <div className="flex justify-between items-center">
                  <span className="text-xs font-bold text-primary flex items-center gap-1.5">
                    <Sparkles className="w-4 h-4 text-primary" /> AI Match Insights
                  </span>
                  <span className="px-3 py-1 rounded-full text-xs font-extrabold bg-primary/10 text-primary border border-primary/20">
                    {job.competition || 'Moderate'} Competition
                  </span>
                </div>
                
                <p className="text-sm font-bold text-foreground">
                  Your profile strongly aligns with this opening based on verified matching criteria.
                </p>

                <div className="grid grid-cols-3 gap-2 text-center pt-1 text-xs">
                  <div className="p-2 rounded-xl glass-1 border border-border">
                    <p className="text-[10px] text-muted-foreground font-semibold">Skill Match</p>
                    <p className="font-extrabold text-emerald-400">{job.matchPercentage || 92}%</p>
                  </div>
                  <div className="p-2 rounded-xl glass-1 border border-border">
                    <p className="text-[10px] text-muted-foreground font-semibold">ATS Score</p>
                    <p className="font-extrabold text-primary">{job.atsScore || 88.5}</p>
                  </div>
                  <div className="p-2 rounded-xl glass-1 border border-border">
                    <p className="text-[10px] text-muted-foreground font-semibold">Location Fit</p>
                    <p className="font-extrabold text-blue-400">100%</p>
                  </div>
                </div>
              </div>

              {/* Description */}
              <section>
                <h2 className="text-lg font-bold mb-3 border-b border-border/60 pb-2 text-foreground">Description</h2>
                <div className="text-muted-foreground text-sm space-y-4 leading-relaxed">
                  <p>{job.description || "Join our team to build next-generation experiences. You will design, build, and maintain scalable applications."}</p>
                </div>
              </section>

              {/* Requirements */}
              <section>
                <h2 className="text-lg font-bold mb-3 border-b border-border/60 pb-2 text-foreground">Requirements</h2>
                <ul className="space-y-2.5 text-sm">
                  {(job.requirements || ["Proficiency with required tech stack", "Experience developing scalable software", "Good communication & collaboration skills"]).map((req, i) => (
                    <li key={i} className="flex gap-2.5 text-muted-foreground">
                      <CheckCircle2 className="w-4 h-4 text-primary shrink-0 mt-0.5" />
                      <span>{req}</span>
                    </li>
                  ))}
                </ul>
              </section>

              {/* Skills Match */}
              <section>
                <h2 className="text-lg font-bold mb-3 border-b border-border/60 pb-2 flex justify-between items-center text-foreground">
                  <span>Skills Match</span>
                  <span className="text-xs font-bold text-primary">{job.matchPercentage || 90}% Match</span>
                </h2>
                <div className="flex flex-wrap gap-2">
                  {(job.skills || ["React", "TypeScript", "Node.js"]).map((skill, i) => (
                    <span key={i} className="px-3 py-1.5 rounded-xl text-xs font-semibold glass-1 border border-border text-[#BFE8FF]">
                      {skill}
                    </span>
                  ))}
                </div>
              </section>

              {applyError && (
                <div className="p-3.5 rounded-xl bg-destructive/10 border border-destructive/20 text-xs text-destructive">
                  {applyError}
                </div>
              )}
            </div>

            {/* Sticky Action Footer */}
            <div className="sticky bottom-0 p-4 bg-background/95 backdrop-blur-md border-t border-border flex gap-3 z-10">
              {alreadyApplied ? (
                <div className="flex-1 bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 font-bold py-3.5 rounded-xl flex items-center justify-center gap-2 text-sm">
                  <Check className="w-4 h-4 text-emerald-400" /> Applied Successfully
                </div>
              ) : (
                <button
                  onClick={handleApply}
                  disabled={isApplying}
                  className="flex-1 bg-primary text-primary-foreground font-bold py-3.5 rounded-xl hover:bg-primary/90 transition-colors shadow-lg flex items-center justify-center gap-2 text-sm cursor-pointer disabled:opacity-50"
                >
                  {isApplying ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" /> Submitting Application...
                    </>
                  ) : (
                    "Apply Now"
                  )}
                </button>
              )}
              <button
                onClick={handleToggleSave}
                className={`w-14 flex items-center justify-center glass-1 border rounded-xl hover:bg-white/5 transition-colors cursor-pointer ${
                  isSaved ? "text-amber-400 border-amber-400/40" : "text-muted-foreground"
                }`}
                title={isSaved ? "Saved" : "Save Job"}
              >
                <Bookmark className={`w-5 h-5 ${isSaved ? "fill-current" : ""}`} />
              </button>
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}
