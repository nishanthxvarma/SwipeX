from app.repositories.job_repository import JobRepository
from app.models.job import JobModel
import uuid
from sqlalchemy import select, delete
from sqlalchemy.orm import joinedload

class JobService:
    def __init__(self, job_repo: JobRepository):
        self.job_repo = job_repo

    async def list_jobs(self, page=1, per_page=10):
        return await self.job_repo.list_jobs(page, per_page)

    async def list_recruiter_jobs(self, recruiter_id=None, company_id=None, page=1, per_page=50):
        return await self.job_repo.list_recruiter_jobs(recruiter_id, company_id, page, per_page)

    async def get_feed(self, user_id: uuid.UUID, page=1, per_page=10):
        return await self.job_repo.get_feed(user_id, page, per_page)

    async def search_jobs(self, query: str, filters: dict = None, page=1, per_page=10):
        return await self.job_repo.search(query, filters, page, per_page)

    async def get_job_detail(self, job_id: uuid.UUID):
        return await self.job_repo.get_by_id(job_id)

    async def create_job(self, job: JobModel):
        return await self.job_repo.create(job)
    
    async def swipe_job(self, user_id: uuid.UUID, job_id: uuid.UUID, direction: str):
        from app.models.application import SwipeModel, SwipeDirection, ApplicationModel, ApplicationStatus
        from sqlalchemy import select
        dir_val = SwipeDirection.right
        if direction == "left":
            dir_val = SwipeDirection.left
        elif direction == "up":
            dir_val = SwipeDirection.up
            
        # Check if swipe already recorded
        existing_swipe = await self.job_repo.db.execute(
            select(SwipeModel).where(SwipeModel.user_id == user_id, SwipeModel.job_id == job_id)
        )
        s_obj = existing_swipe.scalars().first()
        if not s_obj:
            swipe = SwipeModel(
                user_id=user_id,
                job_id=job_id,
                direction=dir_val
            )
            self.job_repo.db.add(swipe)
            await self.job_repo.db.commit()

        # If swiped right, ensure Application is created
        if dir_val == SwipeDirection.right:
            existing_app = await self.job_repo.db.execute(
                select(ApplicationModel).where(ApplicationModel.user_id == user_id, ApplicationModel.job_id == job_id)
            )
            if not existing_app.scalars().first():
                # Fetch job for recruiter notification & ATS score
                job = await self.job_repo.get_by_id(job_id)
                new_app = ApplicationModel(
                    user_id=user_id,
                    job_id=job_id,
                    status=ApplicationStatus.applied,
                    ats_score=88.5,
                    cover_letter="Applied via SwipeX one-tap match."
                )
                self.job_repo.db.add(new_app)
                if job:
                    job.applications_count = (job.applications_count or 0) + 1
                    self.job_repo.db.add(job)
                await self.job_repo.db.commit()
                await self.job_repo.db.refresh(new_app)

                # Send notifications
                try:
                    from app.services.notification_service import NotificationService
                    from app.repositories.notification_repository import NotificationRepository
                    notif_repo = NotificationRepository(self.job_repo.db)
                    notif_service = NotificationService(notif_repo)
                    job_title = job.title if job else "Position"
                    
                    await notif_service.create_notification(
                        user_id=user_id,
                        type_str="application_submitted",
                        title="Application Submitted Successfully!",
                        message=f"Your application for {job_title} was submitted.",
                        metadata={"applicationId": str(new_app.id), "jobId": str(job_id)}
                    )

                    if job and job.recruiter_id:
                        await notif_service.create_notification(
                            user_id=job.recruiter_id,
                            type_str="recruiter_activity",
                            title="New Application Received",
                            message=f"New candidate application received for {job_title}.",
                            metadata={"applicationId": str(new_app.id), "jobId": str(job_id)}
                        )
                except Exception:
                    pass

        return {"success": True}
        
    async def save_job(self, user_id: uuid.UUID, job_id: uuid.UUID):
        from app.models.application import SavedJobModel
        saved = SavedJobModel(
            user_id=user_id,
            job_id=job_id
        )
        self.job_repo.db.add(saved)
        await self.job_repo.db.commit()
        await self.job_repo.db.refresh(saved)
        return saved
        
    async def unsave_job(self, user_id: uuid.UUID, job_id: uuid.UUID):
        from app.models.application import SavedJobModel
        await self.job_repo.db.execute(
            delete(SavedJobModel).where(SavedJobModel.user_id == user_id, SavedJobModel.job_id == job_id)
        )
        await self.job_repo.db.commit()
        return {"success": True}
        
    async def get_saved_jobs(self, user_id: uuid.UUID):
        from app.models.application import SavedJobModel
        res = await self.job_repo.db.execute(
            select(SavedJobModel).options(joinedload(SavedJobModel.job).joinedload(JobModel.company)).where(SavedJobModel.user_id == user_id)
        )
        return res.scalars().all()
