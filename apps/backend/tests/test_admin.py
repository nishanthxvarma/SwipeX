import pytest
import uuid

@pytest.mark.asyncio
async def test_admin_recruiter_verification_rejection_and_notifications(client):
    # 1. Login as Predefined Admin
    from app.main import seed_admin_account
    await seed_admin_account()
    admin_res = await client.post("/api/v1/auth/login", json={
        "email": "sxadmin@gmail.com",
        "password": "Sxpassword1234"
    })
    admin_token = admin_res.json()["access_token"]
    admin_headers = {"Authorization": f"Bearer {admin_token}"}

    # 2. Register Recruiter (initially unverified)
    rec_email = f"rec_{uuid.uuid4().hex[:8]}@swipex.io"
    rec_res = await client.post("/api/v1/auth/register", json={
        "email": rec_email,
        "password": "Password1234!",
        "fullName": "Unverified Recruiter",
        "role": "recruiter"
    })
    rec_id = rec_res.json()["user"]["id"]
    rec_token = rec_res.json()["access_token"]
    rec_headers = {"Authorization": f"Bearer {rec_token}"}

    # 3. Admin lists recruiters -> finds unverified recruiter
    list_res = await client.get("/api/v1/admin/recruiters", headers=admin_headers)
    assert list_res.status_code == 200
    recruiters = list_res.json()
    assert len(recruiters) >= 1
    target = next(r for r in recruiters if r["id"] == rec_id)
    assert target["isVerified"] is False
    assert target["status"] == "PENDING"

    # 4. Admin verifies recruiter -> updates DB & creates audit log & sends notification
    verify_res = await client.put(f"/api/v1/admin/recruiters/{rec_id}/verify", headers=admin_headers)
    assert verify_res.status_code == 200
    assert verify_res.json()["isVerified"] is True
    assert verify_res.json()["status"] == "VERIFIED"

    # Check notification received by recruiter
    notifs_res = await client.get("/api/v1/notifications", headers=rec_headers)
    assert notifs_res.status_code == 200
    notifs = notifs_res.json().get("notifications", [])
    assert any("verified" in n.get("title", "").lower() or "verified" in n.get("message", "").lower() for n in notifs)

    # 5. Admin rejects / un-verifies recruiter with reason
    reject_res = await client.put(f"/api/v1/admin/recruiters/{rec_id}/reject", json={"reason": "Incomplete business documentation."}, headers=admin_headers)
    assert reject_res.status_code == 200
    assert reject_res.json()["isVerified"] is False

    # 6. Admin checks audit log stream -> finds RECRUITER_VERIFIED and RECRUITER_REJECTED events
    activity_res = await client.get("/api/v1/admin/activity", headers=admin_headers)
    assert activity_res.status_code == 200
    logs = activity_res.json()
    assert any("RECRUITER_VERIFIED" in l["action"] for l in logs)
    assert any("RECRUITER_REJECTED" in l["action"] for l in logs)

    # 7. Admin suspends recruiter
    suspend_res = await client.put(f"/api/v1/admin/recruiters/{rec_id}/status", json={"status": "SUSPENDED"}, headers=admin_headers)
    assert suspend_res.status_code == 200
    assert suspend_res.json()["isActive"] is False
    assert suspend_res.json()["status"] == "SUSPENDED"

@pytest.mark.asyncio
async def test_admin_user_management_and_safety_checks(client):
    # 1. Login as Predefined Admin
    from app.main import seed_admin_account
    await seed_admin_account()
    admin_res = await client.post("/api/v1/auth/login", json={
        "email": "sxadmin@gmail.com",
        "password": "Sxpassword1234"
    })
    admin_user = admin_res.json()["user"]
    admin_id = admin_user["id"]
    admin_token = admin_res.json()["access_token"]
    admin_headers = {"Authorization": f"Bearer {admin_token}"}

    # 2. Register Candidate
    cand_email = f"cand_{uuid.uuid4().hex[:8]}@swipex.io"
    cand_res = await client.post("/api/v1/auth/register", json={
        "email": cand_email,
        "password": "Password1234!",
        "fullName": "Test Candidate",
        "role": "job_seeker"
    })
    cand_id = cand_res.json()["user"]["id"]

    # 3. List users -> includes candidate and admin
    users_res = await client.get("/api/v1/admin/users", headers=admin_headers)
    assert users_res.status_code == 200
    users_list = users_res.json()
    assert any(u["id"] == cand_id for u in users_list)
    assert any(u["id"] == admin_id for u in users_list)

    # 4. Admin safety check: Admin CANNOT suspend their own account -> 400 Bad Request
    self_suspend_res = await client.put(f"/api/v1/admin/users/{admin_id}/status", json={"status": "SUSPENDED"}, headers=admin_headers)
    assert self_suspend_res.status_code == 400
    assert "cannot suspend" in self_suspend_res.json()["detail"].lower()

    # 5. Admin suspends candidate -> 200 OK
    suspend_res = await client.put(f"/api/v1/admin/users/{cand_id}/status", json={"status": "SUSPENDED"}, headers=admin_headers)
    assert suspend_res.status_code == 200
    assert suspend_res.json()["status"] == "SUSPENDED"

    # 6. Admin activates candidate -> 200 OK
    activate_res = await client.put(f"/api/v1/admin/users/{cand_id}/status", json={"status": "ACTIVE"}, headers=admin_headers)
    assert activate_res.status_code == 200
    assert activate_res.json()["status"] == "ACTIVE"

@pytest.mark.asyncio
async def test_non_admin_forbidden_from_admin_endpoints(client):
    # Candidate attempt
    cand_res = await client.post("/api/v1/auth/register", json={
        "email": f"intruder_cand_{uuid.uuid4().hex[:8]}@swipex.io",
        "password": "Password1234!",
        "fullName": "Intruder Candidate",
        "role": "job_seeker"
    })
    cand_token = cand_res.json()["access_token"]
    cand_headers = {"Authorization": f"Bearer {cand_token}"}

    res1 = await client.get("/api/v1/admin/recruiters", headers=cand_headers)
    assert res1.status_code == 403

    res2 = await client.get("/api/v1/admin/users", headers=cand_headers)
    assert res2.status_code == 403

    res3 = await client.get("/api/v1/admin/activity", headers=cand_headers)
    assert res3.status_code == 403

    # Recruiter attempt
    rec_res = await client.post("/api/v1/auth/register", json={
        "email": f"intruder_rec_{uuid.uuid4().hex[:8]}@swipex.io",
        "password": "Password1234!",
        "fullName": "Intruder Recruiter",
        "role": "recruiter"
    })
    rec_token = rec_res.json()["access_token"]
    rec_headers = {"Authorization": f"Bearer {rec_token}"}

    res4 = await client.get("/api/v1/admin/recruiters", headers=rec_headers)
    assert res4.status_code == 403

    res5 = await client.get("/api/v1/admin/users", headers=rec_headers)
    assert res5.status_code == 403

    res6 = await client.get("/api/v1/admin/activity", headers=rec_headers)
    assert res6.status_code == 403
