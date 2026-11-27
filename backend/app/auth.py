"""Supabase Auth for the API.

The browser signs in with Supabase and sends its access token as `Authorization: Bearer <jwt>`.
We verify it here:
  * asymmetric keys (default for new Supabase projects): signature checked locally against the
    project's JWKS at /auth/v1/.well-known/jwks.json (cached, refreshed for key rotation);
  * legacy HS256 shared secret: checked locally if SUPABASE_JWT_SECRET is set, otherwise by asking
    Supabase (GET /auth/v1/user with the publishable key).
Issuer and audience ("authenticated") are always checked.

Roles come from `app_metadata.role`: "admin", or anything else is a candidate. The old "evaluator"
role was merged into admin; tokens still carrying it are read as admin.
app_metadata can only be changed with service-role access, so users cannot promote themselves.

When SUPABASE_URL is not configured, auth is off and every request acts as a local admin, so the
offline demo keeps working.
"""
from __future__ import annotations

import time
from dataclasses import dataclass
from typing import Callable

import httpx
import jwt
from fastapi import Depends, Header, HTTPException

from .config import settings

ROLES = {"admin", "candidate"}
LEGACY_ROLES = {"evaluator": "admin"}  # merged into admin


@dataclass(frozen=True)
class User:
    id: str
    email: str
    role: str  # admin | candidate
    name: str

    @property
    def is_staff(self) -> bool:
        return self.role == "admin"


LOCAL_ADMIN = User(id="local", email="local@codesavant.dev", role="admin", name="Local admin")

_jwks_client: jwt.PyJWKClient | None = None
_user_cache: dict[str, tuple[float, dict]] = {}


def auth_enabled() -> bool:
    return bool(settings.supabase_url)


def _issuer() -> str:
    return settings.supabase_url.rstrip("/") + "/auth/v1"


def _jwks() -> jwt.PyJWKClient:
    global _jwks_client
    if _jwks_client is None:
        # lifespan 600s matches Supabase's edge cache, so rotated keys are picked up
        _jwks_client = jwt.PyJWKClient(_issuer() + "/.well-known/jwks.json", cache_keys=True, lifespan=600)
    return _jwks_client


def _verify_via_supabase(token: str) -> dict:
    """Legacy HS256 projects without the secret configured: let Supabase Auth validate the token."""
    hit = _user_cache.get(token)
    if hit and hit[0] > time.time():
        return hit[1]
    if not settings.supabase_publishable_key:
        raise HTTPException(401, "Token uses a shared secret; set SUPABASE_JWT_SECRET or SUPABASE_PUBLISHABLE_KEY")
    try:
        r = httpx.get(_issuer() + "/user", timeout=10,
                      headers={"apikey": settings.supabase_publishable_key, "Authorization": f"Bearer {token}"})
    except httpx.HTTPError:
        raise HTTPException(503, "Could not reach Supabase to verify the session")
    if r.status_code != 200:
        raise HTTPException(401, "Session is invalid or expired")
    u = r.json()
    claims = {"sub": u["id"], "email": u.get("email", ""), "app_metadata": u.get("app_metadata", {}),
              "user_metadata": u.get("user_metadata", {})}
    _user_cache[token] = (time.time() + 60, claims)
    return claims


def verify_token(token: str) -> dict:
    try:
        header = jwt.get_unverified_header(token)
    except jwt.PyJWTError:
        raise HTTPException(401, "Malformed token")
    alg = header.get("alg", "")
    opts = dict(audience="authenticated", issuer=_issuer(), leeway=30)
    try:
        if alg in ("RS256", "ES256", "EdDSA"):
            key = _jwks().get_signing_key_from_jwt(token).key
            return jwt.decode(token, key, algorithms=[alg], **opts)
        if alg == "HS256":
            if settings.supabase_jwt_secret:
                return jwt.decode(token, settings.supabase_jwt_secret, algorithms=["HS256"], **opts)
            return _verify_via_supabase(token)
    except jwt.ExpiredSignatureError:
        raise HTTPException(401, "Session expired, sign in again")
    except jwt.PyJWKClientError:
        raise HTTPException(503, "Could not load Supabase signing keys")
    except jwt.PyJWTError:
        raise HTTPException(401, "Invalid session token")
    raise HTTPException(401, f"Unsupported token algorithm {alg}")


def user_from_claims(c: dict) -> User:
    meta = c.get("user_metadata") or {}
    role = (c.get("app_metadata") or {}).get("role", "candidate")
    role = LEGACY_ROLES.get(role, role)
    email = c.get("email") or ""
    name = meta.get("full_name") or meta.get("name") or email.split("@")[0]
    return User(id=c["sub"], email=email, role=role if role in ROLES else "candidate", name=name)


# Set by the app to a function that says whether a Supabase account still exists. A valid token can
# outlive its account (tokens last up to an hour), so without this a deleted user stays signed in.
account_lookup: Callable[[str], bool] | None = None
ACCOUNT_CACHE_S = 60
_account_seen: dict[str, float] = {}


def _check_account(user_id: str) -> None:
    if account_lookup is None:
        return
    now = time.time()
    if _account_seen.get(user_id, 0) > now:
        return
    if not account_lookup(user_id):
        _account_seen.pop(user_id, None)
        raise HTTPException(401, "This account no longer exists")
    _account_seen[user_id] = now + ACCOUNT_CACHE_S


def current_user(authorization: str | None = Header(default=None)) -> User:
    if not auth_enabled():
        return LOCAL_ADMIN
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(401, "Sign in to continue")
    user = user_from_claims(verify_token(authorization.split(" ", 1)[1].strip()))
    _check_account(user.id)
    return user


def require_admin(user: User = Depends(current_user)) -> User:
    if not user.is_staff:
        raise HTTPException(403, "Admin access required")
    return user


require_staff = require_admin  # one staff role now; kept so existing route dependencies read the same
