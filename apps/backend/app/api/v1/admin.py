from fastapi import APIRouter, Depends, HTTPException, status, Query
from sqlalchemy import select, func, desc
from sqlalchemy.orm import selectinload
from typing import Optional, List
import uuid

from app.core.security import get_current_user, parse_id
from app.api.deps import get_user_service, get_audit_service, get_notification_service
from app.services.user_service import UserService
from app.services.audit_service import AuditService
from app.services.notification_service import NotificationService
from app.models.user import UserModel, ProfileModel
from app.models.job import CompanyModel, JobModel
from app.models.application import ApplicationModel
from app.models.notification import AuditLogModel

router = APIRouter()

def verify_admin_role(current_user: dict):
    role = current_user.get("role", "job_seeker")
    if role != "admin":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Admin access required for platform governance."
        )

@router.get("/recruiters")
async def list_recruiters(
    current_user: dict = Depends(get_current_user),
    user_service: UserService = Depends(get_user_service)
):
    verify_admin_role(current_user)

    stmt = select(UserModel).options(selectinload(UserModel.profile)).where(UserModel.role == "recruiter").order_by(desc(UserModel.created_at))
    res = await user_service.user_repo.db.execute(stmt)
    recruiters = res.scalars().all()

    recruiter_list = []
    for r in recruiters:
        profile = r.profile
        name = profile.full_name if (profile and profile.full_name) else r.email.split("@")[0]
        
        # Calculate real jobs count
        jobs_stmt = select(JobModel).where(JobModel.recruiter_id == r.id)
        jobs_res = await user_service.user_repo.db.execute(jobs_stmt)
        rec_jobs = jobs_res.scalars().all()
        active_jobs_count = len([j for j in rec_jobs if j.is_active])
        total_jobs_count = len(rec_jobs)

        # Derive company name: check latest job or profile headline/bio
        company_name = "Independent Recruiter"
        if rec_jobs:
            latest_job = rec_jobs[0]
            if latest_job.company_id:
                comp_stmt = select(CompanyModel).where(CompanyModel.id == latest_job.company_id)
                comp_res = await user_service.user_repo.db.execute(comp_stmt)
                c_model = comp_res.scalars().first()
                if c_model and c_model.name:
                    company_name = c_model.name
        elif profile and profile.headline:
            if "at " in profile.headline:
                company_name = profile.headline.split("at ")[-1].strip()
            else:
                company_name = profile.headline.strip()

        # Calculate real applications received
        job_ids = [j.id for j in rec_jobs]
        apps_count = 0
        if job_ids:
            apps_stmt = select(func.count(ApplicationModel.id)).where(ApplicationModel.job_id.in_(job_ids))
            apps_res = await user_service.user_repo.db.execute(apps_stmt)
            apps_count = apps_res.scalar_one() or 0

        # Determine status
        if not r.is_active:
            rec_status = "SUSPENDED"
        elif r.is_verified:
            rec_status = "VERIFIED"
        else:
            rec_status = "PENDING"

        recruiter_list.append({
            "id": str(r.id),
            "name": name,
            "company": company_name,
            "email": r.email,
            "status": rec_status,
            "isVerified": r.is_verified,
            "isActive": r.is_active,
            "postsQuota": 25,
            "activeJobs": active_jobs_count,
            "totalJobs": total_jobs_count,
            "applicationsReceived": apps_count,
            "joined": r.created_at.strftime("%Y-%m-%d") if r.created_at else "2026-01-01"
        })

    return recruiter_list

@router.put("/recruiters/{recruiter_id}/verify")
async def verify_recruiter_endpoint(
    recruiter_id: str,
    body: Optional[dict] = None,
    current_user: dict = Depends(get_current_user),
    user_service: UserService = Depends(get_user_service),
    audit_service: AuditService = Depends(get_audit_service),
    notif_service: NotificationService = Depends(get_notification_service)
):
    verify_admin_role(current_user)

    recruiter = await user_service.user_repo.get_by_id(parse_id(recruiter_id))
    if not recruiter:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Recruiter not found")

    is_verified = True if (body is None or body.get("isVerified", True) is not False) else False
    recruiter.is_verified = is_verified
    user_service.user_repo.db.add(recruiter)
    await user_service.user_repo.db.commit()
    await user_service.user_repo.db.refresh(recruiter)

    # Record Audit Log
    action_type = "RECRUITER_VERIFIED" if recruiter.is_verified else "RECRUITER_UNVERIFIED"
    await audit_service.log_event(
        action=action_type,
        resource_type="RECRUITER",
        user_id=parse_id(current_user["id"]),
        resource_id=str(recruiter_id),
        metadata={"email": recruiter.email, "is_verified": recruiter.is_verified}
    )

    # Notify Recruiter
    if recruiter.is_verified:
        try:
            await notif_service.create_notification(
                user_id=recruiter.id,
                type_str="recruiter_activity",
                title="Recruiter Account Verified",
                message="Your recruiter account has been verified by platform administrators. You can now post live positions.",
                metadata={"status": "VERIFIED"}
            )
        except Exception:
            pass

    return {
        "success": True,
        "id": str(recruiter.id),
        "isVerified": recruiter.is_verified,
        "status": "VERIFIED" if (recruiter.is_verified and recruiter.is_active) else ("SUSPENDED" if not recruiter.is_active else "PENDING")
    }

@router.put("/recruiters/{recruiter_id}/reject")
async def reject_recruiter_endpoint(
    recruiter_id: str,
    body: Optional[dict] = None,
    current_user: dict = Depends(get_current_user),
    user_service: UserService = Depends(get_user_service),
    audit_service: AuditService = Depends(get_audit_service),
    notif_service: NotificationService = Depends(get_notification_service)
):
    verify_admin_role(current_user)

    recruiter = await user_service.user_repo.get_by_id(parse_id(recruiter_id))
    if not recruiter:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Recruiter not found")

    reason = (body or {}).get("reason", "Verification credentials did not meet platform guidelines.")
    recruiter.is_verified = False
    user_service.user_repo.db.add(recruiter)
    await user_service.user_repo.db.commit()
    await user_service.user_repo.db.refresh(recruiter)

    # Record Audit Log
    await audit_service.log_event(
        action="RECRUITER_REJECTED",
        resource_type="RECRUITER",
        user_id=parse_id(current_user["id"]),
        resource_id=str(recruiter_id),
        metadata={"email": recruiter.email, "reason": reason}
    )

    # Notify Recruiter
    try:
        await notif_service.create_notification(
            user_id=recruiter.id,
            type_str="recruiter_activity",
            title="Recruiter Verification Rejected",
            message=f"Your recruiter verification request was rejected. Reason: {reason}",
            metadata={"status": "REJECTED", "reason": reason}
        )
    except Exception:
        pass

    return {
        "success": True,
        "id": str(recruiter.id),
        "isVerified": False,
        "status": "PENDING"
    }

@router.put("/recruiters/{recruiter_id}/status")
async def toggle_recruiter_status(
    recruiter_id: str,
    status_data: dict,
    current_user: dict = Depends(get_current_user),
    user_service: UserService = Depends(get_user_service),
    audit_service: AuditService = Depends(get_audit_service),
    notif_service: NotificationService = Depends(get_notification_service)
):
    verify_admin_role(current_user)

    # Admin Safety check
    if str(recruiter_id) == str(current_user.get("id")) or str(recruiter_id) == str(current_user.get("sub")):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Administrators cannot suspend their own account.")

    recruiter = await user_service.user_repo.get_by_id(parse_id(recruiter_id))
    if not recruiter:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Recruiter not found")

    new_status = status_data.get("status", "").upper()
    if new_status == "SUSPENDED":
        recruiter.is_active = False
    elif new_status in ("ACTIVE", "VERIFIED"):
        recruiter.is_active = True

    user_service.user_repo.db.add(recruiter)
    await user_service.user_repo.db.commit()
    await user_service.user_repo.db.refresh(recruiter)

    # Record Audit Log
    action_type = "RECRUITER_SUSPENDED" if not recruiter.is_active else "RECRUITER_ACTIVATED"
    await audit_service.log_event(
        action=action_type,
        resource_type="RECRUITER",
        user_id=parse_id(current_user["id"]),
        resource_id=str(recruiter_id),
        metadata={"email": recruiter.email, "is_active": recruiter.is_active}
    )

    # Notify Recruiter if suspended
    if not recruiter.is_active:
        try:
            await notif_service.create_notification(
                user_id=recruiter.id,
                type_str="recruiter_activity",
                title="Account Suspended",
                message="Your SwipeX recruiter account has been suspended by platform administrators.",
                metadata={"status": "SUSPENDED"}
            )
        except Exception:
            pass

    return {
        "success": True,
        "id": str(recruiter.id),
        "isActive": recruiter.is_active,
        "status": "SUSPENDED" if not recruiter.is_active else ("VERIFIED" if recruiter.is_verified else "PENDING")
    }

@router.get("/users")
async def list_admin_users(
    current_user: dict = Depends(get_current_user),
    user_service: UserService = Depends(get_user_service)
):
    verify_admin_role(current_user)

    stmt = select(UserModel).options(selectinload(UserModel.profile)).order_by(desc(UserModel.created_at))
    res = await user_service.user_repo.db.execute(stmt)
    users = res.scalars().all()

    formatted = []
    for u in users:
        profile = u.profile
        name = profile.full_name if (profile and profile.full_name) else u.email.split("@")[0]
        
        # Calculate real activity count based on role
        activity_count = 0
        company_name = ""
        if u.role == "job_seeker":
            apps_stmt = select(func.count(ApplicationModel.id)).where(ApplicationModel.user_id == u.id)
            apps_res = await user_service.user_repo.db.execute(apps_stmt)
            activity_count = apps_res.scalar_one() or 0
        elif u.role == "recruiter":
            jobs_stmt = select(func.count(JobModel.id)).where(JobModel.recruiter_id == u.id)
            jobs_res = await user_service.user_repo.db.execute(jobs_stmt)
            activity_count = jobs_res.scalar_one() or 0
            if profile and profile.headline:
                company_name = profile.headline.split("at ")[-1].strip() if "at " in profile.headline else profile.headline
        elif u.role == "admin":
            audit_stmt = select(func.count(AuditLogModel.id)).where(AuditLogModel.user_id == u.id)
            audit_res = await user_service.user_repo.db.execute(audit_stmt)
            activity_count = audit_res.scalar_one() or 0

        formatted.append({
            "id": str(u.id),
            "name": name,
            "email": u.email,
            "role": u.role.upper() if hasattr(u.role, "upper") else str(u.role).upper(),
            "status": "ACTIVE" if u.is_active else "SUSPENDED",
            "isVerified": u.is_verified,
            "isActive": u.is_active,
            "joined": u.created_at.strftime("%Y-%m-%d") if u.created_at else "2026-01-01",
            "applications": activity_count,
            "activityCount": activity_count,
            "headline": profile.headline if profile else None,
            "company": company_name,
            "location": profile.location if profile else None,
            "bio": profile.bio if profile else None,
            "skills": profile.skills if profile else []
        })
    return formatted

@router.put("/users/{user_id}/status")
async def update_user_status(
    user_id: str,
    status_data: dict,
    current_user: dict = Depends(get_current_user),
    user_service: UserService = Depends(get_user_service),
    audit_service: AuditService = Depends(get_audit_service),
    notif_service: NotificationService = Depends(get_notification_service)
):
    verify_admin_role(current_user)

    # Admin Safety check
    if str(user_id) == str(current_user.get("id")) or str(user_id) == str(current_user.get("sub")):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Administrators cannot suspend their own account.")

    target_user = await user_service.user_repo.get_by_id(parse_id(user_id))
    if not target_user:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")

    is_active = status_data.get("isActive") if "isActive" in status_data else (status_data.get("status", "").upper() == "ACTIVE")
    target_user.is_active = is_active
    user_service.user_repo.db.add(target_user)
    await user_service.user_repo.db.commit()
    await user_service.user_repo.db.refresh(target_user)

    # Record Audit Log
    action_type = "USER_ACTIVATED" if target_user.is_active else "USER_SUSPENDED"
    await audit_service.log_event(
        action=action_type,
        resource_type="USER",
        user_id=parse_id(current_user["id"]),
        resource_id=str(user_id),
        metadata={"email": target_user.email, "is_active": target_user.is_active, "role": target_user.role}
    )

    # Notify user if suspended
    if not target_user.is_active:
        try:
            await notif_service.create_notification(
                user_id=target_user.id,
                type_str="system_notification",
                title="Account Suspended",
                message="Your SwipeX account has been suspended by platform administrators.",
                metadata={"status": "SUSPENDED"}
            )
        except Exception:
            pass

    return {
        "success": True,
        "id": str(target_user.id),
        "isActive": target_user.is_active,
        "status": "ACTIVE" if target_user.is_active else "SUSPENDED"
    }

@router.get("/activity")
async def get_admin_activity(
    type: Optional[str] = Query("ALL"),
    page: int = Query(1, ge=1),
    limit: int = Query(50, ge=1, le=100),
    current_user: dict = Depends(get_current_user),
    audit_service: AuditService = Depends(get_audit_service)
):
    verify_admin_role(current_user)

    offset = (page - 1) * limit
    logs = await audit_service.get_activity_logs(event_type=type, limit=limit, offset=offset)

    formatted_logs = []
    for l in logs:
        action_name = l.action or "SYSTEM_EVENT"
        severity = "HIGH" if "SUSPEND" in action_name or "FAIL" in action_name or "SECURITY" in action_name or "REJECT" in action_name else "INFO"
        formatted_logs.append({
            "id": str(l.id),
            "type": l.resource_type or "SYSTEM",
            "action": l.action,
            "message": f"{l.action}: {l.resource_type} (Target ID: {l.resource_id or 'Global'})",
            "timestamp": l.created_at.strftime("%Y-%m-%d %H:%M:%S") if l.created_at else "Just now",
            "severity": severity,
            "metadata": l.metadata_json or {}
        })

    return formatted_logs
