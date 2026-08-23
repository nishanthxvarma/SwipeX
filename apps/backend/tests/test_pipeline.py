import pytest
import uuid

@pytest.mark.asyncio
async def test_recruiter_pipeline_end_to_end_lifecycle(client, db_session):
    # 1. Register Recruiter A
    rec_res = await client.post("/api/v1/auth/register", json={
        "email": f"recruiter_a_{uuid.uuid4().hex[:8]}@swipex.io",
        "password": "Password1234!",
        "fullName": "Recruiter Pipeline A",
        "role": "recruiter"
    })
    rec_id = rec_res.json()["user"]["id"]
    rec_token = rec_res.json()["access_token"]
    rec_headers = {"Authorization": f"Bearer {rec_token}"}

    # 2. Register Candidate
    cand_res = await client.post("/api/v1/auth/register", json={
        "email": f"cand_pipeline_{uuid.uuid4().hex[:8]}@swipex.io",
        "password": "Password1234!",
        "fullName": "Jane Pipeline Candidate",
        "role": "job_seeker"
    })
    cand_token = cand_res.json()["access_token"]
    cand_headers = {"Authorization": f"Bearer {cand_token}"}

    # 3. Create a Company and Job owned by Recruiter A
    from app.models.job import CompanyModel, JobModel
    from app.core.security import parse_id
    company = CompanyModel(name="Starlight AI Labs", industry="AI / ML")
    db_session.add(company)
    await db_session.commit()
    await db_session.refresh(company)

    job1 = JobModel(
        company_id=company.id,
        recruiter_id=parse_id(rec_id),
        title="Senior AI Engineer",
        description="Build LLM tools",
        is_active=True
    )
    job2 = JobModel(
        company_id=company.id,
        recruiter_id=parse_id(rec_id),
        title="Frontend Architect",
        description="Build Next.js web applications",
        is_active=True
    )
    db_session.add_all([job1, job2])
    await db_session.commit()
    await db_session.refresh(job1)
    await db_session.refresh(job2)

    # 4. Candidate applies for Job 1
    apply_res = await client.post("/api/v1/applications/", json={
        "jobId": str(job1.id),
        "coverLetter": "Excited to apply for this AI position.",
        "atsScore": 94.0
    }, headers=cand_headers)
    assert apply_res.status_code == 200
    app_id = apply_res.json()["id"]

    # Candidate notification check
    cand_notifs = (await client.get("/api/v1/notifications", headers=cand_headers)).json().get("notifications", [])
    assert any("submitted" in n.get("title", "").lower() or "submitted" in n.get("message", "").lower() for n in cand_notifs)

    # Recruiter notification check
    rec_notifs = (await client.get("/api/v1/notifications", headers=rec_headers)).json().get("notifications", [])
    assert any("application" in n.get("title", "").lower() or "candidate" in n.get("message", "").lower() for n in rec_notifs)

    # Duplicate application check: Applying again should fail with 400
    dup_res = await client.post("/api/v1/applications/", json={
        "jobId": str(job1.id),
        "coverLetter": "Applying second time"
    }, headers=cand_headers)
    assert dup_res.status_code == 400

    # 5. Recruiter fetches pipeline -> Jane in 'new' stage
    pipeline_res = await client.get("/api/v1/applications/recruiter/pipeline", headers=rec_headers)
    assert pipeline_res.status_code == 200
    pipeline = pipeline_res.json()
    assert len(pipeline) >= 1
    found_app = next(a for a in pipeline if a["id"] == app_id)
    assert found_app["name"] == "Jane Pipeline Candidate"
    assert found_app["stage"] == "new"
    assert found_app["roleApplied"] == "Senior AI Engineer"

    # Job filtering check: query with jobId=job1.id -> returns Jane, query with jobId=job2.id -> empty
    pipe_job1_res = await client.get(f"/api/v1/applications/recruiter/pipeline?jobId={job1.id}", headers=rec_headers)
    assert pipe_job1_res.status_code == 200
    assert any(a["id"] == app_id for a in pipe_job1_res.json())

    pipe_job2_res = await client.get(f"/api/v1/applications/recruiter/pipeline?jobId={job2.id}", headers=rec_headers)
    assert pipe_job2_res.status_code == 200
    assert not any(a["id"] == app_id for a in pipe_job2_res.json())

    # 6. Stage Progression: Move to screening
    screening_res = await client.put(f"/api/v1/applications/{app_id}/status", json={"stage": "screening"}, headers=rec_headers)
    assert screening_res.status_code == 200

    # Move to interview
    interview_res = await client.put(f"/api/v1/applications/{app_id}/status", json={"stage": "interview"}, headers=rec_headers)
    assert interview_res.status_code == 200

    # Move to offer
    offer_res = await client.put(f"/api/v1/applications/{app_id}/status", json={"stage": "offer"}, headers=rec_headers)
    assert offer_res.status_code == 200

    # Move to hired
    hired_res = await client.put(f"/api/v1/applications/{app_id}/status", json={"stage": "hired"}, headers=rec_headers)
    assert hired_res.status_code == 200

    # 7. Invalid transition check: Cannot move hired back to screening -> 400
    invalid_res = await client.put(f"/api/v1/applications/{app_id}/status", json={"stage": "screening"}, headers=rec_headers)
    assert invalid_res.status_code == 400

    # 8. Rejection check: Reject hired or active application
    reject_res = await client.put(f"/api/v1/applications/{app_id}/status", json={"stage": "rejected", "reason": "Candidate declined final offer."}, headers=rec_headers)
    assert reject_res.status_code == 200

    # Candidate notification check
    cand_notifs_after = (await client.get("/api/v1/notifications", headers=cand_headers)).json().get("notifications", [])
    assert any("selected" in n.get("title", "").lower() or "not selected" in n.get("message", "").lower() for n in cand_notifs_after)

@pytest.mark.asyncio
async def test_cross_recruiter_isolation_and_authorization(client, db_session):
    from app.models.job import CompanyModel, JobModel
    from app.core.security import parse_id

    # 1. Register Recruiter A
    rec_a_res = await client.post("/api/v1/auth/register", json={
        "email": f"rec_a_{uuid.uuid4().hex[:8]}@swipex.io",
        "password": "Password1234!",
        "fullName": "Recruiter Alpha",
        "role": "recruiter"
    })
    rec_a_id = rec_a_res.json()["user"]["id"]
    rec_a_token = rec_a_res.json()["access_token"]
    rec_a_headers = {"Authorization": f"Bearer {rec_a_token}"}

    # 2. Register Recruiter B
    rec_b_res = await client.post("/api/v1/auth/register", json={
        "email": f"rec_b_{uuid.uuid4().hex[:8]}@swipex.io",
        "password": "Password1234!",
        "fullName": "Recruiter Beta",
        "role": "recruiter"
    })
    rec_b_token = rec_b_res.json()["access_token"]
    rec_b_headers = {"Authorization": f"Bearer {rec_b_token}"}

    # 3. Create Job for Recruiter A
    company = CompanyModel(name="Alpha Corp", industry="Fintech")
    db_session.add(company)
    await db_session.commit()
    await db_session.refresh(company)

    job_a = JobModel(
        company_id=company.id,
        recruiter_id=parse_id(rec_a_id),
        title="Core Java Developer",
        is_active=True
    )
    db_session.add(job_a)
    await db_session.commit()
    await db_session.refresh(job_a)

    # 4. Candidate applies for Recruiter A's Job
    cand_res = await client.post("/api/v1/auth/register", json={
        "email": f"cand_test_{uuid.uuid4().hex[:8]}@swipex.io",
        "password": "Password1234!",
        "fullName": "Test Job Seeker",
        "role": "job_seeker"
    })
    cand_token = cand_res.json()["access_token"]
    cand_headers = {"Authorization": f"Bearer {cand_token}"}

    apply_res = await client.post("/api/v1/applications/", json={
        "jobId": str(job_a.id),
    }, headers=cand_headers)
    app_id = apply_res.json()["id"]

    # 5. Recruiter B tries to view pipeline for Recruiter A's job -> 403 Forbidden
    forbidden_pipe_res = await client.get(f"/api/v1/applications/recruiter/pipeline?jobId={job_a.id}", headers=rec_b_headers)
    assert forbidden_pipe_res.status_code == 403

    # 6. Recruiter B tries to update Recruiter A's candidate application status -> 403 Forbidden
    forbidden_update_res = await client.put(f"/api/v1/applications/{app_id}/status", json={"stage": "screening"}, headers=rec_b_headers)
    assert forbidden_update_res.status_code == 403

    # 7. Candidate tries to access pipeline -> 403 Forbidden
    cand_pipe_res = await client.get("/api/v1/applications/recruiter/pipeline", headers=cand_headers)
    assert cand_pipe_res.status_code == 403
