import pytest
import uuid

@pytest.mark.asyncio
async def test_recruiter_candidate_discovery_persistence_and_isolation(client):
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

    # 3. Register 3 Candidates
    cand_ids = []
    for i in range(3):
        res = await client.post("/api/v1/auth/register", json={
            "email": f"candidate_{i}_{uuid.uuid4().hex[:8]}@swipex.io",
            "password": "Password1234!",
            "fullName": f"Candidate {i}",
            "role": "job_seeker"
        })
        cand_ids.append(res.json()["user"]["id"])

    # 4. Recruiter A fetches candidates -> All initially 'active'
    cands_a_init = (await client.get("/api/v1/users/candidates", headers=rec_a_headers)).json()
    for c_id in cand_ids:
        target = next(c for c in cands_a_init if c["id"] == c_id)
        assert target["evaluationStatus"] == "active"

    # 5. Recruiter A shortlists Candidate 0 and Candidate 1
    await client.post("/api/v1/users/candidates/action", json={
        "candidateId": cand_ids[0],
        "action": "shortlist",
        "notes": "Top candidate"
    }, headers=rec_a_headers)

    await client.post("/api/v1/users/candidates/action", json={
        "candidateId": cand_ids[1],
        "action": "shortlist"
    }, headers=rec_a_headers)

    # 6. Recruiter A refreshes/fetches candidates -> 0 and 1 are 'shortlist', 2 is 'active'
    cands_a_after = (await client.get("/api/v1/users/candidates", headers=rec_a_headers)).json()
    c0 = next(c for c in cands_a_after if c["id"] == cand_ids[0])
    c1 = next(c for c in cands_a_after if c["id"] == cand_ids[1])
    c2 = next(c for c in cands_a_after if c["id"] == cand_ids[2])
    assert c0["evaluationStatus"] == "shortlist"
    assert c1["evaluationStatus"] == "shortlist"
    assert c2["evaluationStatus"] == "active"

    # 7. Recruiter B fetches candidates -> All 3 are still 'active' (Recruiter Isolation Verified!)
    cands_b_after = (await client.get("/api/v1/users/candidates", headers=rec_b_headers)).json()
    c0_b = next(c for c in cands_b_after if c["id"] == cand_ids[0])
    c1_b = next(c for c in cands_b_after if c["id"] == cand_ids[1])
    c2_b = next(c for c in cands_b_after if c["id"] == cand_ids[2])
    assert c0_b["evaluationStatus"] == "active"
    assert c1_b["evaluationStatus"] == "active"
    assert c2_b["evaluationStatus"] == "active"

    # 8. Recruiter A passes Candidate 2
    await client.post("/api/v1/users/candidates/action", json={
        "candidateId": cand_ids[2],
        "action": "pass"
    }, headers=rec_a_headers)

    cands_a_p = (await client.get("/api/v1/users/candidates", headers=rec_a_headers)).json()
    c2_p = next(c for c in cands_a_p if c["id"] == cand_ids[2])
    assert c2_p["evaluationStatus"] == "pass"

    # 9. Recruiter A un-does / restores Candidate 0 back to active
    undo_res = await client.post("/api/v1/users/candidates/action", json={
        "candidateId": cand_ids[0],
        "action": "undo"
    }, headers=rec_a_headers)
    assert undo_res.status_code == 200

    cands_a_restored = (await client.get("/api/v1/users/candidates", headers=rec_a_headers)).json()
    c0_restored = next(c for c in cands_a_restored if c["id"] == cand_ids[0])
    assert c0_restored["evaluationStatus"] == "active"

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
