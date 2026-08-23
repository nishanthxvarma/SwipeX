from app.repositories.user_repository import UserRepository
import uuid

class UserService:
    def __init__(self, user_repo: UserRepository):
        self.user_repo = user_repo
    
    async def get_profile(self, user_id):
        return await self.user_repo.get_profile(user_id)
    
    async def update_profile(self, user_id, profile_data):
        profile = await self.user_repo.get_profile(user_id)
        if not profile:
            from app.models.user import ProfileModel
            uid = uuid.UUID(user_id) if isinstance(user_id, str) else user_id
            profile = ProfileModel(user_id=uid)
            self.user_repo.db.add(profile)

        if hasattr(profile_data, "model_dump"):
            data = profile_data.model_dump(exclude_unset=True)
        elif isinstance(profile_data, dict):
            data = profile_data
        else:
            data = {}

        field_map = {
            "fullName": "full_name",
            "about": "bio",
            "experienceYears": "experience_years",
            "socialLinks": "social_links",
            "githubUrl": "github_url",
            "linkedinUrl": "linkedin_url",
            "portfolioUrl": "portfolio_url",
            "profileCompletion": "profile_completion"
        }

        for k, v in data.items():
            db_field = field_map.get(k, k)
            if hasattr(profile, db_field) and v is not None:
                setattr(profile, db_field, v)

        # Dynamic profile completion % calculation
        filled_count = 0
        total_fields = 7
        if profile.full_name: filled_count += 1
        if profile.headline: filled_count += 1
        if profile.bio: filled_count += 1
        if profile.location: filled_count += 1
        if profile.skills and len(profile.skills) > 0: filled_count += 1
        if (profile.experiences and len(profile.experiences) > 0) or profile.experience_years: filled_count += 1
        if profile.github_url or profile.linkedin_url or profile.portfolio_url or (profile.social_links and len(profile.social_links) > 0): filled_count += 1

        completion_pct = max(10, int((filled_count / total_fields) * 100))
        profile.profile_completion = f"{completion_pct}%"

        return await self.user_repo.update_profile(profile)
    
    async def get_dashboard_stats(self, user_id):
        from app.models.application import ApplicationModel, ApplicationStatus
        from app.models.job import JobModel
        from sqlalchemy import select, func, and_
        from app.core.security import parse_id
        
        u_id = parse_id(user_id)
        user = await self.user_repo.get_by_id(u_id)
        if not user:
            return {"stats": {}}
            
        role = user.role.value if hasattr(user.role, "value") else str(user.role)
        
        if role in ("recruiter", "RECRUITER"):
            # Recruiter stats
            jobs_res = await self.user_repo.db.execute(
                select(func.count(JobModel.id)).where(and_(JobModel.recruiter_id == u_id, JobModel.is_active == True))
            )
            active_jobs = jobs_res.scalar() or 0
            
            apps_res = await self.user_repo.db.execute(
                select(ApplicationModel).join(JobModel, ApplicationModel.job_id == JobModel.id).where(JobModel.recruiter_id == u_id)
            )
            apps = apps_res.scalars().all()
            total_apps = len(apps)
            shortlisted = sum(1 for a in apps if a.status in (ApplicationStatus.shortlisted, ApplicationStatus.reviewing))
            interviews = sum(1 for a in apps if a.status == ApplicationStatus.interview)
            offers = sum(1 for a in apps if a.status == ApplicationStatus.offer)
            hired = sum(1 for a in apps if a.status == ApplicationStatus.hired)
            
            return {
                "role": "recruiter",
                "stats": {
                    "activeJobs": active_jobs,
                    "totalApplicants": total_apps,
                    "shortlisted": shortlisted,
                    "interviews": interviews,
                    "offers": offers,
                    "hired": hired
                }
            }
        else:
            # Job Seeker stats
            apps_res = await self.user_repo.db.execute(
                select(ApplicationModel).where(ApplicationModel.user_id == u_id)
            )
            apps = apps_res.scalars().all()
            total_apps = len(apps)
            shortlisted = sum(1 for a in apps if a.status in (ApplicationStatus.shortlisted, ApplicationStatus.reviewing))
            interviews = sum(1 for a in apps if a.status == ApplicationStatus.interview)
            offers = sum(1 for a in apps if a.status == ApplicationStatus.offer)
            hired = sum(1 for a in apps if a.status == ApplicationStatus.hired)
            rejected = sum(1 for a in apps if a.status == ApplicationStatus.rejected)
            
            profile = await self.user_repo.get_profile(u_id)
            completion = profile.profile_completion if profile and profile.profile_completion else "80%"
            
            return {
                "role": "job_seeker",
                "stats": {
                    "totalApplications": total_apps,
                    "shortlisted": shortlisted,
                    "interviews": interviews,
                    "offers": offers,
                    "hired": hired,
                    "rejected": rejected,
                    "profileCompletion": completion
                }
            }

    async def get_candidates(self, recruiter_id=None):
        return await self.user_repo.get_candidates(recruiter_id=recruiter_id)

    async def record_candidate_action(self, recruiter_id, candidate_id, action_type, job_id=None, notes=None):
        from app.models.application import RecruiterCandidateActionModel, CandidateActionType, ApplicationModel, ApplicationStatus
        from app.models.job import JobModel
        from app.core.security import parse_id
        from sqlalchemy import select, and_
        r_id = parse_id(recruiter_id)
        c_id = parse_id(candidate_id)
        j_id = parse_id(job_id) if job_id else None

        clean_action = (action_type or "").lower()
        if clean_action in ("undo", "active", "reset"):
            await self.user_repo.delete_candidate_action(r_id, c_id)
            return {
                "id": str(uuid.uuid4()),
                "recruiter_id": r_id,
                "candidate_id": c_id,
                "action": "active",
                "status": "active"
            }

        target_action = CandidateActionType.shortlist if clean_action == "shortlist" else (CandidateActionType.pass_candidate if clean_action == "pass" else CandidateActionType.interest)

        existing = await self.user_repo.get_candidate_action(r_id, c_id)
        if existing:
            existing.action = target_action
            if j_id:
                existing.job_id = j_id
            if notes:
                existing.notes = notes
            self.user_repo.db.add(existing)
            await self.user_repo.db.commit()
            await self.user_repo.db.refresh(existing)
            action_record = existing
        else:
            action_record = RecruiterCandidateActionModel(
                recruiter_id=r_id,
                candidate_id=c_id,
                job_id=j_id,
                action=target_action,
                notes=notes
            )
            action_record = await self.user_repo.save_candidate_action(action_record)

        # If shortlisting, synchronize applicant's application status and dispatch candidate notification
        if clean_action == "shortlist":
            from sqlalchemy.orm import joinedload
            # Find candidate's application for this recruiter's job(s)
            app_stmt = (
                select(ApplicationModel)
                .options(joinedload(ApplicationModel.job))
                .join(JobModel, ApplicationModel.job_id == JobModel.id)
                .where(and_(ApplicationModel.user_id == c_id, JobModel.recruiter_id == r_id))
            )
            if j_id:
                app_stmt = app_stmt.where(ApplicationModel.job_id == j_id)
            app_res = await self.user_repo.db.execute(app_stmt)
            target_apps = app_res.scalars().all()

            # Update application status to shortlisted if currently applied
            for a in target_apps:
                if a.status in (ApplicationStatus.applied, "applied"):
                    a.status = ApplicationStatus.shortlisted
                    self.user_repo.db.add(a)
            if target_apps:
                await self.user_repo.db.commit()

            # Dispatch notification to candidate
            from app.services.notification_service import NotificationService
            from app.repositories.notification_repository import NotificationRepository
            notif_repo = NotificationRepository(self.user_repo.db)
            notif_service = NotificationService(notif_repo)
            
            job_title = "your applied position"
            job_id_meta = None
            if target_apps and target_apps[0].job:
                j = target_apps[0].job
                job_title = j.title if j and j.title else "your applied position"
                job_id_meta = str(target_apps[0].job_id)
            elif j_id:
                from app.models.job import JobModel
                j_res = await self.user_repo.db.execute(select(JobModel).where(JobModel.id == j_id))
                fetched_job = j_res.scalars().first()
                if fetched_job:
                    job_title = fetched_job.title
                    job_id_meta = str(j_id)

            await notif_service.create_notification(
                user_id=c_id,
                type_str="application_status_changed",
                title="You're Shortlisted! 🌟",
                message=f"A recruiter has shortlisted your profile for {job_title}.",
                metadata={"jobId": job_id_meta, "action": "shortlist"}
            )

        return action_record
