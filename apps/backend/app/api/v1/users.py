from fastapi import APIRouter, Depends, HTTPException
from app.api.deps import get_user_service, get_audit_service
from app.services.user_service import UserService
from app.services.audit_service import AuditService
from app.core.security import get_current_user, parse_id

router = APIRouter()

def format_candidate(cand_item) -> dict:
    applied_jobs = []
    if isinstance(cand_item, (tuple, list)):
        user = cand_item[0]
        evaluation_status = cand_item[1]
        if len(cand_item) > 2:
            applied_jobs = cand_item[2] or []
    else:
        user = cand_item
        evaluation_status = "active"

    profile = user.profile
    full_name = profile.full_name if profile and profile.full_name else (user.email.split("@")[0] if user.email else "Candidate")
    
    colors = ["#3B82F6", "#10B981", "#8B5CF6", "#F59E0B", "#EF4444", "#EC4899"]
    color_idx = sum(ord(c) for c in full_name) % len(colors)
    avatar_color = colors[color_idx]
    
    headline = profile.headline if profile and profile.headline else "Software Engineer"
    location = profile.location if profile and profile.location else "Remote"
    skills = profile.skills if profile and profile.skills else []
    bio = profile.bio if profile and profile.bio else "Passionate software professional with experience building modern web and backend applications."
    exp = profile.experience_years if profile and profile.experience_years else "2+ Years Exp"
    if exp and not exp.lower().endswith("exp") and not exp.lower().endswith("years"):
        exp = f"{exp} Years Exp"
        
    scores = [int(j["atsScore"]) for j in applied_jobs if j.get("atsScore") is not None]
    match_score = max(scores) if scores else (min(98, max(75, 70 + len(skills) * 3)) if skills else 88)
        
    return {
        "id": str(user.id),
        "name": full_name,
        "headline": headline,
        "location": location,
        "experience": exp,
        "matchScore": match_score,
        "skills": skills if skills else ["React", "TypeScript", "Node.js"],
        "bio": bio,
        "color": avatar_color,
        "initials": "".join([n[0] for n in full_name.split() if n])[:2].upper() if full_name else "C",
        "email": user.email,
        "evaluationStatus": evaluation_status,
        "appliedJobs": applied_jobs,
        "primaryJob": applied_jobs[0] if applied_jobs else None
    }

from app.schemas.auth import ProfileUpdate, ProfileResponse

def format_profile_dict(profile) -> dict:
    if not profile:
        return {}
    return {
        "id": str(profile.id) if profile.id else None,
        "userId": str(profile.user_id) if profile.user_id else None,
        "user_id": str(profile.user_id) if profile.user_id else None,
        "fullName": profile.full_name or "",
        "full_name": profile.full_name or "",
        "headline": profile.headline or "",
        "bio": profile.bio or "",
        "about": profile.bio or "",
        "location": profile.location or "",
        "phone": profile.phone or "",
        "skills": profile.skills or [],
        "experience_years": profile.experience_years or "",
        "experienceYears": profile.experience_years or "",
        "education": profile.education or [],
        "certifications": profile.certifications or [],
        "projects": profile.projects or [],
        "experiences": profile.experiences or [],
        "socialLinks": profile.social_links or [],
        "social_links": profile.social_links or [],
        "githubUrl": profile.github_url or "",
        "github_url": profile.github_url or "",
        "linkedinUrl": profile.linkedin_url or "",
        "linkedin_url": profile.linkedin_url or "",
        "portfolioUrl": profile.portfolio_url or "",
        "portfolio_url": profile.portfolio_url or "",
        "profileCompletion": profile.profile_completion or "25%",
        "profile_completion": profile.profile_completion or "25%"
    }

@router.get("/profile")
async def get_profile(
    current_user: dict = Depends(get_current_user),
    user_service: UserService = Depends(get_user_service)
):
    profile = await user_service.get_profile(current_user["id"])
    return format_profile_dict(profile)

@router.put("/profile")
@router.patch("/profile")
async def update_profile(
    body: ProfileUpdate,
    current_user: dict = Depends(get_current_user),
    user_service: UserService = Depends(get_user_service)
):
    profile = await user_service.update_profile(current_user["id"], body)
    return format_profile_dict(profile)

@router.get("/dashboard/stats")
async def dashboard_stats(
    current_user: dict = Depends(get_current_user),
    user_service: UserService = Depends(get_user_service)
):
    return await user_service.get_dashboard_stats(current_user["id"])

from app.schemas.auth import ProfileUpdate, ProfileResponse, CandidateActionRequest

@router.get("/candidates")
async def get_candidates(
    current_user: dict = Depends(get_current_user),
    user_service: UserService = Depends(get_user_service)
):
    role = current_user.get("role", "job_seeker")
    if role not in ("recruiter", "admin"):
        raise HTTPException(status_code=403, detail="Recruiter access required")
    recruiter_id = current_user.get("id") or current_user.get("sub")
    candidates = await user_service.get_candidates(recruiter_id=recruiter_id)
    return [format_candidate(c) for c in candidates]

@router.post("/candidates/action")
async def candidate_action(
    body: CandidateActionRequest,
    current_user: dict = Depends(get_current_user),
    user_service: UserService = Depends(get_user_service),
    audit_service: AuditService = Depends(get_audit_service)
):
    role = current_user.get("role", "job_seeker")
    if role not in ("recruiter", "admin"):
        raise HTTPException(status_code=403, detail="Recruiter or Admin access required")
    
    if not body.candidate_id:
        raise HTTPException(status_code=400, detail="candidate_id required")
    
    clean_action = (body.action or "").lower()
    allowed_actions = ("pass", "shortlist", "interest", "undo", "active", "reset")
    if clean_action not in allowed_actions:
        raise HTTPException(status_code=400, detail=f"Action must be one of: {allowed_actions}")

    recruiter_id = current_user.get("id") or current_user.get("sub")
    action_result = await user_service.record_candidate_action(
        recruiter_id=recruiter_id,
        candidate_id=body.candidate_id,
        action_type=clean_action,
        job_id=body.job_id,
        notes=body.notes
    )

    # Log audit event
    audit_action = f"CANDIDATE_{clean_action.upper()}"
    await audit_service.log_event(
        action=audit_action,
        resource_type="CANDIDATE_DISCOVERY",
        user_id=parse_id(recruiter_id),
        resource_id=str(body.candidate_id),
        metadata={"action": clean_action, "job_id": body.job_id}
    )

    is_dict = isinstance(action_result, dict)
    return {
        "success": True,
        "actionId": str(action_result["id"]) if is_dict else str(action_result.id),
        "recruiterId": str(recruiter_id),
        "candidateId": str(body.candidate_id),
        "action": clean_action,
        "status": clean_action
    }

@router.get("/")
async def list_all_users(
    current_user: dict = Depends(get_current_user),
    user_service: UserService = Depends(get_user_service)
):
    role = current_user.get("role", "job_seeker")
    if role != "admin":
        raise HTTPException(status_code=403, detail="Admin access required")
    from app.models.user import UserModel
    from sqlalchemy import select
    from sqlalchemy.orm import selectinload
    stmt = select(UserModel).options(selectinload(UserModel.profile))
    res = await user_service.user_repo.db.execute(stmt)
    users = res.scalars().all()
    
    formatted = []
    for u in users:
        profile = u.profile
        name = profile.full_name if profile and profile.full_name else u.email.split("@")[0]
        formatted.append({
            "id": str(u.id),
            "name": name,
            "email": u.email,
            "role": u.role.upper(),
            "status": "ACTIVE" if u.is_active else "INACTIVE",
            "joined": u.created_at.strftime("%Y-%m-%d") if u.created_at else "2026-01-01",
            "applications": 5
        })
    return formatted
