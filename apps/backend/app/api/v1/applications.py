from fastapi import APIRouter, Depends, HTTPException, status, Query
from typing import Optional
from app.api.deps import get_application_repository, get_notification_service, get_job_repository, get_audit_service
from app.repositories.application_repository import ApplicationRepository
from app.repositories.job_repository import JobRepository
from app.services.notification_service import NotificationService
from app.services.audit_service import AuditService
from app.models.application import ApplicationModel, ApplicationStatus
from app.models.job import JobModel
from app.core.security import get_current_user, parse_id
import uuid

router = APIRouter()

def format_application(app) -> dict:
    job = app.job
    company_name = job.company.name if job and job.company else "Tech Corp"
    title = job.title if job else "Software Engineer"
    location = job.location if job else "Remote"
    
    # logo color mapping
    colors = ["#4285F4", "#E50914", "#0668E1", "#FF9900", "#635BFF"]
    color_idx = sum(ord(c) for c in company_name) % len(colors)
    logo_color = colors[color_idx]
    
    salary_str = ""
    if job and job.salary_min and job.salary_max:
        salary_str = f"${int(job.salary_min/1000)}K - ${int(job.salary_max/1000)}K"
    elif job and job.salary_min:
        salary_str = f"${int(job.salary_min/1000)}K+"
    else:
        salary_str = "$140,000 / yr"
        
    return {
        "id": str(app.id),
        "company": company_name,
        "title": title,
        "status": app.status.value if isinstance(app.status, ApplicationStatus) else app.status,
        "date": app.applied_at.strftime("%b %d, %Y") if app.applied_at else "Today",
        "color": logo_color,
        "initials": company_name[0].upper() if company_name else "T",
        "location": location,
        "salary": salary_str,
        "notes": app.cover_letter or "Applied via SwipeX one-tap apply."
    }

@router.post("/")
async def create_application(
    app_data: dict,
    current_user: dict = Depends(get_current_user),
    app_repo: ApplicationRepository = Depends(get_application_repository),
    job_repo: JobRepository = Depends(get_job_repository),
    notif_service: NotificationService = Depends(get_notification_service),
    audit_service: AuditService = Depends(get_audit_service)
):
    user_id = parse_id(current_user["sub"])
    job_id = parse_id(app_data["jobId"])

    # Verify job exists
    job = await job_repo.get_by_id(job_id)
    if not job:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Job posting not found")

    application = ApplicationModel(
        user_id=user_id,
        job_id=job_id,
        status=ApplicationStatus.applied,
        cover_letter=app_data.get("coverLetter"),
        resume_url=app_data.get("resumeUrl"),
        ats_score=app_data.get("atsScore", 88.5)
    )

    try:
        created_app = await app_repo.create_application(application)
    except Exception as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Application already submitted for this job."
        )

    job_title = job.title or "Position"

    # Trigger candidate notification
    await notif_service.create_notification(
        user_id=user_id,
        type_str="application_submitted",
        title="Application Submitted Successfully!",
        message=f"Your application for {job_title} was submitted.",
        metadata={"applicationId": str(created_app.id), "jobId": str(job_id)}
    )

    # Trigger recruiter notification if job has recruiter_id
    if job.recruiter_id:
        try:
            await notif_service.create_notification(
                user_id=job.recruiter_id,
                type_str="recruiter_activity",
                title="New Application Received",
                message=f"New candidate application received for {job_title}.",
                metadata={"applicationId": str(created_app.id), "jobId": str(job_id)}
            )
        except Exception:
            pass

    # Audit log
    await audit_service.log_event(
        action="APPLICATION_SUBMITTED",
        resource_type="APPLICATION",
        user_id=user_id,
        resource_id=str(created_app.id),
        metadata={"job_id": str(job_id), "job_title": job_title}
    )

    created_app.job = job
    return format_application(created_app)

@router.get("/")
async def get_applications(
    page: int = Query(1, ge=1),
    perPage: int = Query(20, ge=1, le=50),
    current_user: dict = Depends(get_current_user),
    app_repo: ApplicationRepository = Depends(get_application_repository)
):
    user_id = parse_id(current_user["sub"])
    apps = await app_repo.get_user_applications(user_id=user_id, page=page, per_page=perPage)
    return [format_application(a) for a in apps]

@router.get("/{app_id}")
async def get_application(
    app_id: str,
    current_user: dict = Depends(get_current_user),
    app_repo: ApplicationRepository = Depends(get_application_repository)
):
    user_id = parse_id(current_user["sub"])
    apps = await app_repo.get_user_applications(user_id=user_id, page=1, per_page=100)
    for a in apps:
        if str(a.id) == str(app_id):
            return format_application(a)
    raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Application not found")

@router.post("/from-discovery")
@router.post("/recruiter/pipeline/from-discovery")
async def create_pipeline_from_discovery(
    data: dict,
    current_user: dict = Depends(get_current_user),
    app_repo: ApplicationRepository = Depends(get_application_repository),
    job_repo: JobRepository = Depends(get_job_repository),
    audit_service: AuditService = Depends(get_audit_service),
    notif_service: NotificationService = Depends(get_notification_service)
):
    role = current_user.get("role", "job_seeker")
    if role not in ("recruiter", "admin"):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Recruiter or Admin access required")
    
    recruiter_id = parse_id(current_user["sub"])
    candidate_id = parse_id(data.get("candidateId") or data.get("candidate_id"))
    job_id = parse_id(data.get("jobId") or data.get("job_id"))

    if not candidate_id or not job_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="candidateId and jobId are required.")

    # Verify job ownership
    job = await job_repo.get_by_id(job_id)
    if not job:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Job not found.")
    if role == "recruiter" and job.recruiter_id and str(job.recruiter_id) != str(recruiter_id):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Unauthorized: Job belongs to another recruiter.")

    # Check if application already exists for (candidate_id, job_id)
    existing_app = await app_repo.get_by_user_and_job(user_id=candidate_id, job_id=job_id)
    if existing_app:
        if existing_app.status in (ApplicationStatus.applied, ApplicationStatus.reviewing, ApplicationStatus.shortlisted, ApplicationStatus.interview, ApplicationStatus.offer, ApplicationStatus.hired):
            created_app = existing_app
        else:
            existing_app.status = ApplicationStatus.applied
            app_repo.db.add(existing_app)
            await app_repo.db.commit()
            await app_repo.db.refresh(existing_app)
            created_app = existing_app
    else:
        new_app = ApplicationModel(
            user_id=candidate_id,
            job_id=job_id,
            status=ApplicationStatus.applied,
            ats_score=data.get("atsScore", 92.0),
            cover_letter=data.get("notes") or "Candidate added to pipeline via Recruiter Discovery."
        )
        created_app = await app_repo.create_application(new_app)

    # Upsert recruiter candidate action
    from app.models.application import RecruiterCandidateActionModel, CandidateActionType
    from sqlalchemy import select
    action_res = await app_repo.db.execute(
        select(RecruiterCandidateActionModel).where(
            RecruiterCandidateActionModel.recruiter_id == recruiter_id,
            RecruiterCandidateActionModel.candidate_id == candidate_id
        )
    )
    existing_action = action_res.scalars().first()
    if existing_action:
        existing_action.action = CandidateActionType.shortlist
        existing_action.job_id = job_id
        if data.get("notes"):
            existing_action.notes = data.get("notes")
        app_repo.db.add(existing_action)
        await app_repo.db.commit()
    else:
        new_action = RecruiterCandidateActionModel(
            recruiter_id=recruiter_id,
            candidate_id=candidate_id,
            job_id=job_id,
            action=CandidateActionType.shortlist,
            notes=data.get("notes")
        )
        app_repo.db.add(new_action)
        await app_repo.db.commit()

    # Log Audit event
    await audit_service.log_event(
        action="CANDIDATE_MOVED_TO_PIPELINE",
        resource_type="APPLICATION",
        user_id=recruiter_id,
        resource_id=str(created_app.id),
        metadata={"candidate_id": str(candidate_id), "job_id": str(job_id), "job_title": job.title}
    )

    return {
        "success": True,
        "applicationId": str(created_app.id),
        "candidateId": str(candidate_id),
        "jobId": str(job_id),
        "stage": "new",
        "source": "Recruiter Discovery"
    }

@router.get("/recruiter/pipeline")
async def get_recruiter_pipeline(
    jobId: Optional[str] = Query(None),
    current_user: dict = Depends(get_current_user),
    app_repo: ApplicationRepository = Depends(get_application_repository),
    job_repo: JobRepository = Depends(get_job_repository)
):
    role = current_user.get("role", "job_seeker")
    if role not in ("recruiter", "admin"):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Recruiter or Admin access required")

    user_id = parse_id(current_user["sub"])
    parsed_job_id = parse_id(jobId) if jobId else None

    # If recruiter specified a jobId, verify they own that job
    if role == "recruiter" and parsed_job_id:
        selected_job = await job_repo.get_by_id(parsed_job_id)
        if not selected_job or (selected_job.recruiter_id and str(selected_job.recruiter_id) != str(user_id)):
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Access to another recruiter's job is prohibited.")

    # Query applications scoped to recruiter
    scoped_recruiter_id = user_id if role == "recruiter" else None
    apps = await app_repo.get_recruiter_pipeline_applications(recruiter_id=scoped_recruiter_id, job_id=parsed_job_id)

    # Fetch recruiter candidate actions to identify Recruiter Discovery sources
    from app.models.application import RecruiterCandidateActionModel, CandidateActionType
    from sqlalchemy import select
    act_stmt = select(RecruiterCandidateActionModel).where(RecruiterCandidateActionModel.recruiter_id == user_id)
    act_res = await app_repo.db.execute(act_stmt)
    discovery_actions = act_res.scalars().all()
    discovery_job_pairs = {(str(a.candidate_id), str(a.job_id)) for a in discovery_actions if a.job_id}
    discovery_candidates = {str(a.candidate_id) for a in discovery_actions if a.action in (CandidateActionType.shortlist, CandidateActionType.interest)}

    def map_stage(status_val):
        s = status_val.value if hasattr(status_val, "value") else str(status_val)
        if s == "applied": return "new"
        if s in ("reviewing", "shortlisted"): return "screening"
        if s == "interview": return "interview"
        if s == "offer": return "offer"
        if s == "hired": return "hired"
        if s == "rejected": return "rejected"
        return "new"

    colors = ["#3B82F6", "#10B981", "#8B5CF6", "#F59E0B", "#EF4444", "#EC4899"]

    pipeline_list = []
    for a in apps:
        cand_user = a.user
        cand_profile = cand_user.profile if cand_user else None
        name = cand_profile.full_name if (cand_profile and cand_profile.full_name) else (cand_user.email.split("@")[0] if cand_user else "Candidate")
        color_idx = sum(ord(c) for c in name) % len(colors)
        
        job = a.job
        job_title = job.title if job else "General Applicant"
        company_name = job.company.name if (job and job.company) else "SwipeX Partner"

        cand_id_str = str(a.user_id)
        job_id_str = str(a.job_id) if a.job_id else ""
        is_discovery = (cand_id_str, job_id_str) in discovery_job_pairs or (cand_id_str in discovery_candidates and a.cover_letter and "Discovery" in a.cover_letter)
        source_label = "Recruiter Discovery" if is_discovery else "Applied"

        pipeline_list.append({
            "id": str(a.id),
            "applicationId": str(a.id),
            "candidateId": cand_id_str,
            "name": name,
            "roleApplied": job_title,
            "jobTitle": job_title,
            "jobId": str(job.id) if job else None,
            "company": company_name,
            "source": source_label,
            "stage": map_stage(a.status),
            "status": a.status.value if hasattr(a.status, "value") else str(a.status),
            "matchScore": int(a.ats_score) if a.ats_score is not None else 88,
            "appliedDate": a.applied_at.strftime("%b %d, %Y") if a.applied_at else "Recent",
            "email": cand_user.email if cand_user else "applicant@swipex.io",
            "phone": cand_profile.phone if cand_profile else None,
            "location": cand_profile.location if cand_profile else None,
            "headline": cand_profile.headline if cand_profile else None,
            "bio": cand_profile.bio if cand_profile else None,
            "skills": cand_profile.skills if cand_profile and cand_profile.skills else [],
            "color": colors[color_idx],
            "initials": "".join([n[0] for n in name.split() if n])[:2].upper(),
            "resumeUrl": a.resume_url,
            "coverLetter": a.cover_letter
        })

    return pipeline_list

@router.put("/{app_id}/status")
@router.patch("/{app_id}/status")
async def update_status(
    app_id: str,
    status_data: dict,
    current_user: dict = Depends(get_current_user),
    app_repo: ApplicationRepository = Depends(get_application_repository),
    job_repo: JobRepository = Depends(get_job_repository),
    notif_service: NotificationService = Depends(get_notification_service),
    audit_service: AuditService = Depends(get_audit_service)
):
    role = current_user.get("role", "job_seeker")
    if role not in ("recruiter", "admin"):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Recruiter or Admin access required")

    user_id = parse_id(current_user["sub"])
    parsed_app_id = parse_id(app_id)

    # Fetch existing application with job
    result = await app_repo.db.execute(
        select_app_stmt := __import__('sqlalchemy').select(ApplicationModel).where(ApplicationModel.id == parsed_app_id)
    )
    existing_app = result.scalars().first()
    if not existing_app:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Application not found")

    job = await job_repo.get_by_id(existing_app.job_id)
    # Recruiter authorization check
    if role == "recruiter" and job and job.recruiter_id:
        if str(job.recruiter_id) != str(user_id):
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Unauthorized to modify another recruiter's application.")

    raw_status = (status_data.get("status") or status_data.get("stage") or "").lower()
    
    stage_to_status = {
        "new": "applied",
        "new_applicant": "applied",
        "applied": "applied",
        "screening": "reviewing",
        "reviewing": "reviewing",
        "shortlisted": "shortlisted",
        "interview": "interview",
        "interviewing": "interview",
        "offer": "offer",
        "offer_extended": "offer",
        "hired": "hired",
        "rejected": "rejected"
    }
    new_status = stage_to_status.get(raw_status, raw_status)

    # Valid transitions check: prevent nonsensical backward transition like HIRED -> SCREENING
    curr_status_str = existing_app.status.value if hasattr(existing_app.status, "value") else str(existing_app.status)
    if curr_status_str == "hired" and new_status not in ("hired", "rejected"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid status transition: A hired candidate cannot be moved back to active screening."
        )

    updated_app = await app_repo.update_status(application_id=app_id, status=new_status)
    if not updated_app:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Application not found")

    job_title = job.title if job else "Position"

    # Candidate notification mapping
    if new_status in (ApplicationStatus.reviewing.value, "reviewing", "shortlisted"):
        notif_type = "application_status_changed"
        title = "Application Moved to Screening"
        msg = f"Your application for {job_title} has moved to Screening."
        audit_action = "APPLICATION_MOVED_TO_SCREENING"
    elif new_status in (ApplicationStatus.interview.value, "interview"):
        notif_type = "interview_scheduled"
        title = "Interview Stage Reached! 🎉"
        msg = f"Your application for {job_title} has progressed to the Interviewing stage."
        audit_action = "APPLICATION_MOVED_TO_INTERVIEWING"
    elif new_status in (ApplicationStatus.offer.value, "offer"):
        notif_type = "application_status_changed"
        title = "Offer Extended! 🏆"
        msg = f"You have received an offer update for your {job_title} application."
        audit_action = "APPLICATION_OFFER_EXTENDED"
    elif new_status in (ApplicationStatus.hired.value, "hired"):
        notif_type = "application_status_changed"
        title = "Congratulations on Being Hired! 🎊"
        msg = f"Congratulations! You have been selected for {job_title}."
        audit_action = "APPLICATION_HIRED"
    elif new_status in (ApplicationStatus.rejected.value, "rejected"):
        notif_type = "application_status_changed"
        title = "Application Status Update"
        reason = status_data.get("reason")
        msg = f"Your application for {job_title} was not selected to move forward."
        if reason:
            msg += f" (Note: {reason})"
        audit_action = "APPLICATION_REJECTED"
    else:
        notif_type = "application_status_changed"
        title = "Application Status Update"
        msg = f"Your application for {job_title} is now {new_status}."
        audit_action = f"APPLICATION_STATUS_{new_status.upper()}"

    await notif_service.create_notification(
        user_id=updated_app.user_id,
        type_str=notif_type,
        title=title,
        message=msg,
        metadata={"applicationId": str(app_id), "jobId": str(job.id) if job else None, "newStatus": new_status}
    )

    # Record Audit Log
    await audit_service.log_event(
        action=audit_action,
        resource_type="APPLICATION",
        user_id=user_id,
        resource_id=str(app_id),
        metadata={"job_id": str(job.id) if job else None, "previous_status": curr_status_str, "new_status": new_status}
    )

    updated_app.job = job
    return format_application(updated_app)
