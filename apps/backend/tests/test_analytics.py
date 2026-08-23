import pytest
import uuid
from app.models.job import CompanyModel, JobModel
from app.models.resume import ResumeModel
from app.models.application import ApplicationStatus
from app.models.notification import InterviewScheduleModel, InterviewType
from datetime import datetime, timezone, timedelta

@pytest.mark.asyncio
async def test_candidate_analytics_zero_fake_data(client, db_session):
    # 1. Register brand new candidate
    cand_res = await client.post("/api/v1/auth/register", json={
        "email": f"zero_analytics_{uuid.uuid4().hex[:6]}@swipex.io",
        "password": "Password1234!",
        "fullName": "Zero Analytics User",
        "role": "job_seeker"
    })
    token = cand_res.json()["access_token"]
    headers = {"Authorization": f"Bearer {token}"}

    # 2. Query candidate analytics -> MUST NOT have fake fallbacks
    res = await client.get("/api/v1/analytics/candidate?timeRange=30d", headers=headers)
    assert res.status_code == 200
    data = res.json()
    assert data["totalJobsViewed"] == 0
    assert data["jobsLiked"] == 0
    assert data["jobsRejected"] == 0
    assert data["jobsSaved"] == 0
    assert data["applicationsSubmitted"] == 0
    assert data["interviewsCount"] == 0
    assert data["offersCount"] == 0
    assert data["careerScore"] is None
    assert data["hasResume"] is False
    assert data["applicationSuccessRatePct"] == 0.0

@pytest.mark.asyncio
async def test_candidate_analytics_lifecycle_and_time_ranges(client, db_session):
    # 1. Register Recruiter and Candidate
    rec_res = await client.post("/api/v1/auth/register", json={
        "email": f"rec_an_{uuid.uuid4().hex[:6]}@swipex.io",
        "password": "Password1234!",
        "fullName": "Recruiter Analytics",
        "role": "recruiter"
    })
    rec_headers = {"Authorization": f"Bearer {rec_res.json()['access_token']}"}
    rec_id = rec_res.json()["user"]["id"]

    cand_res = await client.post("/api/v1/auth/register", json={
        "email": f"cand_an_{uuid.uuid4().hex[:6]}@swipex.io",
        "password": "Password1234!",
        "fullName": "Candidate Analytics",
        "role": "job_seeker"
    })
    cand_token = cand_res.json()["access_token"]
    cand_headers = {"Authorization": f"Bearer {cand_token}"}
    cand_id = cand_res.json()["user"]["id"]

    # 2. Recruiter posts 2 jobs
    j1 = await client.post("/api/v1/jobs/", json={
        "title": "Senior React Developer",
        "description": "Build high scale frontend applications",
        "salaryMin": 120000,
        "salaryMax": 160000,
        "skills": ["React", "TypeScript", "Tailwind CSS"]
    }, headers=rec_headers)
    j1_id = j1.json()["id"]

    j2 = await client.post("/api/v1/jobs/", json={
        "title": "Staff Backend Engineer",
        "description": "Build distributed cloud services",
        "salaryMin": 160000,
        "salaryMax": 200000,
        "skills": ["Python", "PostgreSQL", "Docker"]
    }, headers=rec_headers)
    j2_id = j2.json()["id"]

    # 3. Add Resume with ATS Score for Candidate
    resume = ResumeModel(
        user_id=uuid.UUID(cand_id),
        filename="resume.pdf",
        original_name="resume.pdf",
        file_path="/resumes/resume.pdf",
        raw_text="Experienced Software Engineer with React and Python",
        ats_score=87.5,
        is_active=True
    )
    db_session.add(resume)
    await db_session.commit()

    # 4. Candidate saves Job 1
    save_res = await client.post(f"/api/v1/jobs/{j1_id}/save", headers=cand_headers)
    assert save_res.status_code == 200

    # 5. Candidate swipes right on Job 1 (creates application)
    swipe_res = await client.post("/api/v1/jobs/swipe", json={
        "jobId": j1_id,
        "direction": "right"
    }, headers=cand_headers)
    assert swipe_res.status_code == 200

    # 6. Candidate applies to Job 2
    app2_res = await client.post("/api/v1/applications/", json={
        "jobId": j2_id,
        "coverLetter": "Excited for Staff Backend role",
        "atsScore": 90.0
    }, headers=cand_headers)
    assert app2_res.status_code == 200
    app2_id = app2_res.json()["id"]

    # 7. Query Candidate Analytics (30d)
    res_30d = await client.get("/api/v1/analytics/candidate?timeRange=30d", headers=cand_headers)
    assert res_30d.status_code == 200
    data_30d = res_30d.json()
    assert data_30d["applicationsSubmitted"] == 2
    assert data_30d["jobsSaved"] == 1
    assert data_30d["jobsLiked"] == 1
    assert data_30d["careerScore"] == 87.5
    assert data_30d["hasResume"] is True
    assert len(data_30d["activityTimeline"]) > 0

    # 8. Recruiter advances Job 2 application to INTERVIEW
    status_res = await client.patch(f"/api/v1/applications/{app2_id}/status", json={
        "status": "interview"
    }, headers=rec_headers)
    assert status_res.status_code == 200

    # 9. Query Candidate Analytics again -> interviewsCount MUST reflect 1
    res_after = await client.get("/api/v1/analytics/candidate?timeRange=30d", headers=cand_headers)
    assert res_after.status_code == 200
    data_after = res_after.json()
    assert data_after["interviewsCount"] == 1

    # 10. Verify time range query parameters (7d, 90d, all)
    res_7d = await client.get("/api/v1/analytics/candidate?timeRange=7d", headers=cand_headers)
    assert res_7d.status_code == 200
    assert len(res_7d.json()["activityTimeline"]) == 7

    res_90d = await client.get("/api/v1/analytics/candidate?timeRange=90d", headers=cand_headers)
    assert res_90d.status_code == 200

    res_all = await client.get("/api/v1/analytics/candidate?timeRange=all", headers=cand_headers)
    assert res_all.status_code == 200

@pytest.mark.asyncio
async def test_candidate_analytics_isolation(client):
    # Register Candidate A
    cand_a_res = await client.post("/api/v1/auth/register", json={
        "email": f"cand_a_{uuid.uuid4().hex[:6]}@swipex.io",
        "password": "Password1234!",
        "fullName": "Candidate A",
        "role": "job_seeker"
    })
    headers_a = {"Authorization": f"Bearer {cand_a_res.json()['access_token']}"}

    # Register Candidate B
    cand_b_res = await client.post("/api/v1/auth/register", json={
        "email": f"cand_b_{uuid.uuid4().hex[:6]}@swipex.io",
        "password": "Password1234!",
        "fullName": "Candidate B",
        "role": "job_seeker"
    })
    headers_b = {"Authorization": f"Bearer {cand_b_res.json()['access_token']}"}

    # Query Analytics for Candidate A and Candidate B
    data_a = (await client.get("/api/v1/analytics/candidate", headers=headers_a)).json()
    data_b = (await client.get("/api/v1/analytics/candidate", headers=headers_b)).json()

    assert data_a["applicationsSubmitted"] == 0
    assert data_b["applicationsSubmitted"] == 0

@pytest.mark.asyncio
async def test_recruiter_analytics_zero_fake_data(client):
    rec_res = await client.post("/api/v1/auth/register", json={
        "email": f"rec_an_{uuid.uuid4().hex[:6]}@swipex.io",
        "password": "Password1234!",
        "fullName": "Recruiter Analytics User",
        "role": "recruiter"
    })
    token = rec_res.json()["access_token"]
    headers = {"Authorization": f"Bearer {token}"}

    res = await client.get("/api/v1/analytics/recruiter", headers=headers)
    assert res.status_code == 200
    data = res.json()
    assert isinstance(data["activeJobsCount"], int)
    assert isinstance(data["applicationsReceivedCount"], int)
    assert isinstance(data["avgApplicantMatchScore"], (int, float))
    assert len(data["pipelineDistribution"]) == 7

