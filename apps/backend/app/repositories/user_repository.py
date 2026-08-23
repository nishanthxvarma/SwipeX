from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, update, delete
from app.models.user import UserModel, ProfileModel
import uuid

class UserRepository:
    def __init__(self, db: AsyncSession):
        self.db = db

    async def get_by_id(self, user_id):
        from app.core.security import parse_id
        user_id = parse_id(user_id)
        result = await self.db.execute(select(UserModel).where(UserModel.id == user_id))
        return result.scalars().first()

    async def get_by_email(self, email: str):
        result = await self.db.execute(select(UserModel).where(UserModel.email == email))
        return result.scalars().first()

    async def create(self, user: UserModel):
        self.db.add(user)
        await self.db.commit()
        await self.db.refresh(user)
        return user

    async def update(self, user: UserModel):
        self.db.add(user)
        await self.db.commit()
        await self.db.refresh(user)
        return user

    async def delete(self, user_id):
        from app.core.security import parse_id
        user_id = parse_id(user_id)
        await self.db.execute(delete(UserModel).where(UserModel.id == user_id))
        await self.db.commit()

    async def get_profile(self, user_id):
        from app.core.security import parse_id
        user_id = parse_id(user_id)
        result = await self.db.execute(select(ProfileModel).where(ProfileModel.user_id == user_id))
        profile = result.scalars().first()
        if not profile:
            user = await self.get_by_id(user_id)
            if user:
                name = user.email.split("@")[0] if user.email else "Candidate"
                profile = ProfileModel(user_id=user_id, full_name=name, profile_completion="10%")
                self.db.add(profile)
                await self.db.commit()
                await self.db.refresh(profile)
        return profile

    async def update_profile(self, profile: ProfileModel):
        self.db.add(profile)
        await self.db.commit()
        await self.db.refresh(profile)
        return profile

    async def get_by_google_id(self, google_id: str):
        result = await self.db.execute(select(UserModel).where(UserModel.google_id == google_id))
        return result.scalars().first()

    async def get_candidates(self, recruiter_id=None):
        return await self.get_candidates_with_evaluations(recruiter_id)

    async def get_candidates_with_evaluations(self, recruiter_id=None):
        from sqlalchemy.orm import selectinload
        from app.models.application import ApplicationModel, RecruiterCandidateActionModel
        from app.models.job import JobModel
        from app.core.security import parse_id

        if recruiter_id:
            r_id = parse_id(recruiter_id)
            # 1. Fetch applications for jobs owned by this recruiter
            app_stmt = (
                select(ApplicationModel)
                .join(JobModel, ApplicationModel.job_id == JobModel.id)
                .where(JobModel.recruiter_id == r_id)
                .options(
                    selectinload(ApplicationModel.user).selectinload(UserModel.profile),
                    selectinload(ApplicationModel.job)
                )
                .order_by(ApplicationModel.applied_at.desc())
            )
            app_res = await self.db.execute(app_stmt)
            applications = app_res.scalars().all()

            # 2. Fetch candidate evaluation actions for this recruiter
            actions_res = await self.db.execute(
                select(RecruiterCandidateActionModel).where(RecruiterCandidateActionModel.recruiter_id == r_id)
            )
            eval_map = {str(act.candidate_id): (act.action.value if hasattr(act.action, "value") else str(act.action)) for act in actions_res.scalars().all()}

            # 3. Group by candidate user_id
            candidates_dict = {}
            for app in applications:
                cand = app.user
                if not cand or not cand.is_active:
                    continue
                cand_id_str = str(cand.id)
                if cand_id_str not in candidates_dict:
                    candidates_dict[cand_id_str] = {
                        "user": cand,
                        "applied_jobs": []
                    }
                candidates_dict[cand_id_str]["applied_jobs"].append({
                    "jobId": str(app.job_id),
                    "jobTitle": app.job.title if app.job else "Position",
                    "applicationId": str(app.id),
                    "status": app.status.value if hasattr(app.status, "value") else str(app.status),
                    "atsScore": app.ats_score,
                    "appliedAt": app.applied_at.isoformat() if app.applied_at else None
                })

            result_list = []
            for cand_id_str, cand_data in candidates_dict.items():
                eval_status = eval_map.get(cand_id_str, "active")
                result_list.append((cand_data["user"], eval_status, cand_data["applied_jobs"]))

            return result_list

        # If no recruiter_id (e.g. system or fallback), fetch active job seekers with applications
        app_stmt = (
            select(ApplicationModel)
            .options(
                selectinload(ApplicationModel.user).selectinload(UserModel.profile),
                selectinload(ApplicationModel.job)
            )
            .order_by(ApplicationModel.applied_at.desc())
        )
        app_res = await self.db.execute(app_stmt)
        applications = app_res.scalars().all()
        candidates_dict = {}
        for app in applications:
            cand = app.user
            if not cand or not cand.is_active:
                continue
            cand_id_str = str(cand.id)
            if cand_id_str not in candidates_dict:
                candidates_dict[cand_id_str] = {
                    "user": cand,
                    "applied_jobs": []
                }
            candidates_dict[cand_id_str]["applied_jobs"].append({
                "jobId": str(app.job_id),
                "jobTitle": app.job.title if app.job else "Position",
                "applicationId": str(app.id),
                "status": app.status.value if hasattr(app.status, "value") else str(app.status),
                "atsScore": app.ats_score,
                "appliedAt": app.applied_at.isoformat() if app.applied_at else None
            })

        return [(data["user"], "active", data["applied_jobs"]) for data in candidates_dict.values()]

    async def create_password_reset_token(self, token_record):
        self.db.add(token_record)
        await self.db.commit()
        await self.db.refresh(token_record)
        return token_record

    async def get_valid_password_reset_token(self, token_hash: str):
        from app.models.user import PasswordResetTokenModel
        from datetime import datetime, timezone
        result = await self.db.execute(
            select(PasswordResetTokenModel).where(
                PasswordResetTokenModel.token_hash == token_hash,
                PasswordResetTokenModel.is_used == False,
                PasswordResetTokenModel.expires_at > datetime.now(timezone.utc)
            )
        )
        return result.scalars().first()

    async def mark_password_reset_token_used(self, token_id: uuid.UUID):
        from app.models.user import PasswordResetTokenModel
        result = await self.db.execute(select(PasswordResetTokenModel).where(PasswordResetTokenModel.id == token_id))
        t = result.scalars().first()
        if t:
            t.is_used = True
            self.db.add(t)
            await self.db.commit()

    async def save_refresh_token(self, refresh_record):
        self.db.add(refresh_record)
        await self.db.commit()
        await self.db.refresh(refresh_record)
        return refresh_record

    async def get_valid_refresh_token(self, token_hash: str):
        from app.models.user import RefreshTokenModel
        from datetime import datetime, timezone
        result = await self.db.execute(
            select(RefreshTokenModel).where(
                RefreshTokenModel.token_hash == token_hash,
                RefreshTokenModel.is_revoked == False,
                RefreshTokenModel.expires_at > datetime.now(timezone.utc)
            )
        )
        return result.scalars().first()

    async def revoke_refresh_tokens_for_user(self, user_id):
        from app.core.security import parse_id
        user_id = parse_id(user_id)
        from app.models.user import RefreshTokenModel
        result = await self.db.execute(select(RefreshTokenModel).where(RefreshTokenModel.user_id == user_id, RefreshTokenModel.is_revoked == False))
        for token in result.scalars().all():
            token.is_revoked = True
            self.db.add(token)
        await self.db.commit()

    async def save_candidate_action(self, action_record):
        self.db.add(action_record)
        await self.db.commit()
        await self.db.refresh(action_record)
        return action_record

    async def delete_candidate_action(self, recruiter_id, candidate_id):
        from app.core.security import parse_id
        r_id = parse_id(recruiter_id)
        c_id = parse_id(candidate_id)
        from app.models.application import RecruiterCandidateActionModel
        await self.db.execute(
            delete(RecruiterCandidateActionModel).where(
                RecruiterCandidateActionModel.recruiter_id == r_id,
                RecruiterCandidateActionModel.candidate_id == c_id
            )
        )
        await self.db.commit()

    async def get_candidate_action(self, recruiter_id, candidate_id):
        from app.core.security import parse_id
        recruiter_id = parse_id(recruiter_id)
        candidate_id = parse_id(candidate_id)
        from app.models.application import RecruiterCandidateActionModel
        result = await self.db.execute(
            select(RecruiterCandidateActionModel).where(
                RecruiterCandidateActionModel.recruiter_id == recruiter_id,
                RecruiterCandidateActionModel.candidate_id == candidate_id
            )
        )
        return result.scalars().first()
