import pytest
import uuid

@pytest.mark.asyncio
async def test_recruiter_pipeline_and_discovery_full_workflow(client):
    # 1. Register Recruiter A
    rec_a_res = await client.post("/api/v1/auth/register", json={
        "email": f"rec_a_{uuid.uuid4().hex[:8]}@swipex.io",
        "password": "Password1234!",
        "fullName": "Recruiter A",
        "role": "recruiter"
    })
    rec_a_token = rec_a_res.json()["access_token"]
    rec_a_headers = {"Authorization": f"Bearer {rec_a_token}"}

    # 2. Register Recruiter B
    rec_b_res = await client.post("/api/v1/auth/register", json={
        "email": f"rec_b_{uuid.uuid4().hex[:8]}@swipex.io",
        "password": "Password1234!",
        "fullName": "Recruiter B",
        "role": "recruiter"
    })
    rec_b_token = rec_b_res.json()["access_token"]
    rec_b_headers = {"Authorization": f"Bearer {rec_b_token}"}

    # 3. Recruiter A creates a Job: "Java Software Engineer"
    job_res = await client.post("/api/v1/jobs/", json={
        "title": "Java Software Engineer",
        "department": "Engineering",
        "location": "Remote",
        "salaryMin": 120000,
        "salaryMax": 160000,
        "skills": ["Java", "Spring Boot", "PostgreSQL"],
        "description": "Develop scalable backend services in Java."
    }, headers=rec_a_headers)
    assert job_res.status_code == 200
    job_id = job_res.json()["id"]

    # 4. Register Candidate 1 (Applies to Recruiter A's Job)
    cand_1_res = await client.post("/api/v1/auth/register", json={
        "email": f"cand_1_{uuid.uuid4().hex[:8]}@swipex.io",
        "password": "Password1234!",
        "fullName": "Nishanth Seeker",
        "role": "job_seeker"
    })
    cand_1_id = cand_1_res.json()["user"]["id"]
    cand_1_token = cand_1_res.json()["access_token"]
    cand_1_headers = {"Authorization": f"Bearer {cand_1_token}"}

    # 5. Register Candidate 2 (Applies to Recruiter A's Job)
    cand_2_res = await client.post("/api/v1/auth/register", json={
        "email": f"cand_2_{uuid.uuid4().hex[:8]}@swipex.io",
        "password": "Password1234!",
        "fullName": "Abhigna Seeker",
        "role": "job_seeker"
    })
    cand_2_id = cand_2_res.json()["user"]["id"]
    cand_2_token = cand_2_res.json()["access_token"]
    cand_2_headers = {"Authorization": f"Bearer {cand_2_token}"}

    # 6. Register Candidate 3 (Does NOT apply to Recruiter A's Job)
    cand_3_res = await client.post("/api/v1/auth/register", json={
        "email": f"cand_3_{uuid.uuid4().hex[:8]}@swipex.io",
        "password": "Password1234!",
        "fullName": "Random Seeker",
        "role": "job_seeker"
    })
    cand_3_id = cand_3_res.json()["user"]["id"]

    # 7. Candidate 1 & 2 apply to Recruiter A's Job
    app_1_res = await client.post("/api/v1/applications/", json={
        "jobId": job_id,
        "coverLetter": "Excited for Java Engineer role"
    }, headers=cand_1_headers)
    assert app_1_res.status_code == 200

    app_2_res = await client.post("/api/v1/applications/", json={
        "jobId": job_id,
        "coverLetter": "Experienced Spring developer"
    }, headers=cand_2_headers)
    assert app_2_res.status_code == 200

    # 8. Recruiter A checks Candidate Discovery:
    # Candidates 1 & 2 MUST be visible. Candidate 3 MUST NOT be visible!
    disc_res = await client.get("/api/v1/users/candidates", headers=rec_a_headers)
    assert disc_res.status_code == 200
    disc_cands = disc_res.json()
    disc_ids = [c["id"] for c in disc_cands]
    assert cand_1_id in disc_ids
    assert cand_2_id in disc_ids
    assert cand_3_id not in disc_ids  # Non-applicant is not in recruiter's discovery!

    # 9. Recruiter B checks Candidate Discovery:
    # Recruiter B has no applicants, so Candidate Discovery is empty!
    disc_b_res = await client.get("/api/v1/users/candidates", headers=rec_b_headers)
    assert disc_b_res.status_code == 200
    assert len(disc_b_res.json()) == 0

    # 10. Recruiter A checks Pipeline:
    # Candidate 1 & 2 are in pipeline with stage='new' and source='Applied'
    pipeline_res = await client.get("/api/v1/applications/recruiter/pipeline", headers=rec_a_headers)
    assert pipeline_res.status_code == 200
    pipeline = pipeline_res.json()
    assert len(pipeline) == 2
    app_1_pipe = next(p for p in pipeline if p["candidateId"] == cand_1_id)
    assert app_1_pipe["stage"] == "new"
    assert app_1_pipe["source"] == "Applied"

    # 11. Recruiter A shortlists Candidate 1 in Candidate Discovery
    await client.post("/api/v1/users/candidates/action", json={
        "candidateId": cand_1_id,
        "action": "shortlist",
        "jobId": job_id
    }, headers=rec_a_headers)

    # 12. Recruiter A moves Candidate 1 from Discovery into Pipeline for this Job
    move_res = await client.post("/api/v1/applications/from-discovery", json={
        "candidateId": cand_1_id,
        "jobId": job_id,
        "notes": "Shortlisted candidate moved to pipeline"
    }, headers=rec_a_headers)
    assert move_res.status_code == 200

    # 13. Pipeline reflects Candidate 1 as "Recruiter Discovery" source
    pipeline_after_move = (await client.get("/api/v1/applications/recruiter/pipeline", headers=rec_a_headers)).json()
    cand_1_pipe = next(p for p in pipeline_after_move if p["candidateId"] == cand_1_id)
    assert cand_1_pipe["source"] == "Recruiter Discovery"

    # 14. Move Candidate 1 through stages: new -> screening -> interview -> offer -> hired
    app_1_id = cand_1_pipe["id"]
    for next_stage, expected_status in [
        ("screening", "reviewing"),
        ("interview", "interview"),
        ("offer", "offer"),
        ("hired", "hired")
    ]:
        status_res = await client.patch(f"/api/v1/applications/{app_1_id}/status", json={"stage": next_stage}, headers=rec_a_headers)
        assert status_res.status_code == 200
        assert status_res.json()["status"] == expected_status

    # 15. Reject Candidate 2
    app_2_pipe = next(p for p in pipeline_after_move if p["candidateId"] == cand_2_id)
    rej_res = await client.patch(f"/api/v1/applications/{app_2_pipe['id']}/status", json={
        "stage": "rejected",
        "reason": "Looking for more years of experience"
    }, headers=rec_a_headers)
    assert rej_res.status_code == 200
    assert rej_res.json()["status"] == "rejected"

    # 16. Recruiter B checks pipeline: MUST be empty (Recruiter isolation!)
    pipeline_b = (await client.get("/api/v1/applications/recruiter/pipeline", headers=rec_b_headers)).json()
    assert len(pipeline_b) == 0

    # 17. Recruiter A checks Recruiter Analytics
    analytics_res = await client.get("/api/v1/analytics/recruiter", headers=rec_a_headers)
    assert analytics_res.status_code == 200
    analytics = analytics_res.json()
    assert analytics["activeJobsCount"] == 1
    assert analytics["applicationsReceivedCount"] == 2
    # 18. Verify Candidate 1 notifications (Application Submitted, Shortlisted, Screening, Interview, Offer, Hired)
    notifs_res = await client.get("/api/v1/notifications", headers=cand_1_headers)
    assert notifs_res.status_code == 200
    notifs = notifs_res.json()["notifications"]
    assert len(notifs) >= 5
    notif_titles = [n["title"] for n in notifs]
    assert any("Application Submitted" in t for t in notif_titles)
    assert any("Shortlisted" in t for t in notif_titles)
    assert any("Interview" in t for t in notif_titles)
    assert any("Offer" in t for t in notif_titles)
    assert any("Hired" in t for t in notif_titles)

    # 19. Verify unread notification count & mark-as-read persistence
    unread_res = await client.get("/api/v1/notifications/unread-count", headers=cand_1_headers)
    assert unread_res.status_code == 200
    initial_unread = unread_res.json()["unreadCount"]
    assert initial_unread > 0

    first_notif_id = notifs[0]["id"]
    mark_read_res = await client.put(f"/api/v1/notifications/{first_notif_id}/read", headers=cand_1_headers)
    assert mark_read_res.status_code == 200
    res_data = mark_read_res.json()
    assert res_data.get("is_read") is True or res_data.get("isRead") is True

    unread_after = (await client.get("/api/v1/notifications/unread-count", headers=cand_1_headers)).json()["unreadCount"]
    assert unread_after == initial_unread - 1

    # 20. Verify Candidate 1 Dashboard Stats reflect database state
    cand_stats_res = await client.get("/api/v1/users/dashboard/stats", headers=cand_1_headers)
    assert cand_stats_res.status_code == 200
    cand_stats = cand_stats_res.json()["stats"]
    assert cand_stats["totalApplications"] == 1
    assert cand_stats["hired"] == 1

    # 21. Verify Duplicate Application Prevention
    dup_app_res = await client.post("/api/v1/applications/", json={
        "jobId": job_id,
        "coverLetter": "Duplicate attempt"
    }, headers=cand_1_headers)
    assert dup_app_res.status_code == 400
    assert "already submitted" in dup_app_res.json()["detail"].lower()

@pytest.mark.asyncio
async def test_candidate_forbidden_from_candidate_actions(client):
    # Candidate tries to call candidate action endpoint
    cand_res = await client.post("/api/v1/auth/register", json={
        "email": f"seeker_attempt_{uuid.uuid4().hex[:8]}@swipex.io",
        "password": "Password1234!",
        "fullName": "Seeker Attempt",
        "role": "job_seeker"
    })
    token = cand_res.json()["access_token"]
    headers = {"Authorization": f"Bearer {token}"}

    action_res = await client.post("/api/v1/users/candidates/action", json={
        "candidateId": str(cand_res.json()["user"]["id"]),
        "action": "shortlist"
    }, headers=headers)
    assert action_res.status_code == 403

@pytest.mark.asyncio
async def test_swipe_right_creates_persisted_application_and_syncs_tracker(client):
    # 1. Register Recruiter
    rec_res = await client.post("/api/v1/auth/register", json={
        "email": f"rec_swipe_{uuid.uuid4().hex[:8]}@swipex.io",
        "password": "Password1234!",
        "fullName": "Recruiter Swipe",
        "role": "recruiter"
    })
    rec_token = rec_res.json()["access_token"]
    rec_headers = {"Authorization": f"Bearer {rec_token}"}

    # 2. Recruiter creates Job 1 and Job 2
    j1_res = await client.post("/api/v1/jobs/", json={
        "title": "Fullstack Next.js Engineer",
        "description": "Build high performance web applications in Next.js",
        "salaryMin": 130000,
        "salaryMax": 170000,
        "skills": ["Next.js", "React", "TypeScript"]
    }, headers=rec_headers)
    j1_id = j1_res.json()["id"]

    j2_res = await client.post("/api/v1/jobs/", json={
        "title": "Backend Python Engineer",
        "description": "Build scalable APIs in FastAPI and PostgreSQL",
        "salaryMin": 140000,
        "salaryMax": 180000,
        "skills": ["Python", "FastAPI", "PostgreSQL"]
    }, headers=rec_headers)
    j2_id = j2_res.json()["id"]

    # 3. Register Candidate
    cand_res = await client.post("/api/v1/auth/register", json={
        "email": f"cand_swipe_{uuid.uuid4().hex[:8]}@swipex.io",
        "password": "Password1234!",
        "fullName": "Candidate Swipe",
        "role": "job_seeker"
    })
    cand_token = cand_res.json()["access_token"]
    cand_headers = {"Authorization": f"Bearer {cand_token}"}
    cand_id = cand_res.json()["user"]["id"]

    # 4. Candidate swipes right on Job 1 via POST /api/v1/jobs/swipe
    swipe_res = await client.post("/api/v1/jobs/swipe", json={
        "jobId": j1_id,
        "direction": "right"
    }, headers=cand_headers)
    assert swipe_res.status_code == 200

    # 5. Candidate applies to Job 2 via POST /api/v1/applications/
    app_res = await client.post("/api/v1/applications/", json={
        "jobId": j2_id,
        "coverLetter": "Excited for Python role"
    }, headers=cand_headers)
    assert app_res.status_code == 200

    # 6. Candidate fetches applications tracker (GET /api/v1/applications/)
    # MUST return 2 applications
    tracker_res = await client.get("/api/v1/applications/", headers=cand_headers)
    assert tracker_res.status_code == 200
    apps = tracker_res.json()
    assert len(apps) == 2
    titles = [a["title"] for a in apps]
    assert "Fullstack Next.js Engineer" in titles
    assert "Backend Python Engineer" in titles

    # 7. Recruiter checks Candidate Discovery
    disc_res = await client.get("/api/v1/users/candidates", headers=rec_headers)
    assert disc_res.status_code == 200
    disc = disc_res.json()
    assert any(c["id"] == cand_id for c in disc)

    # 8. Recruiter shortlists Candidate for Job 1
    shortlist_res = await client.post("/api/v1/users/candidates/action", json={
        "candidateId": cand_id,
        "action": "shortlist",
        "jobId": j1_id
    }, headers=rec_headers)
    assert shortlist_res.status_code == 200

    # 9. Candidate refetches applications tracker:
    # Job 1 status MUST be shortlisted, Job 2 status MUST remain applied
    tracker_res_2 = await client.get("/api/v1/applications/", headers=cand_headers)
    assert tracker_res_2.status_code == 200
    apps_2 = tracker_res_2.json()
    j1_app = next(a for a in apps_2 if a["title"] == "Fullstack Next.js Engineer")
    j2_app = next(a for a in apps_2 if a["title"] == "Backend Python Engineer")
    assert j1_app["status"] in ("shortlisted", "reviewing")
    assert j2_app["status"] == "applied"

