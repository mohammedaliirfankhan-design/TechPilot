from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.organization import Organization
from app.models.organization_user import OrganizationUser
from app.models.user import User
from app.schemas.auth import (
    LoginRequest,
    LoginResponse,
    LoginVerifyRequest,
    RegisterRequest,
    TokenResponse,
    UserResponse,
)
from app.services import login_guard, sign_in_log, two_factor
from app.services.auth import (
    create_access_token,
    create_mfa_ticket,
    decode_access_token,
    decode_mfa_ticket,
    hash_password,
    verify_password,
)


router = APIRouter(
    prefix="/api/v1/auth",
    tags=["Authentication"],
)


security = HTTPBearer(
    scheme_name="UserBearer",
    description="User JWT access token",
)


@router.post(
    "/register",
    response_model=TokenResponse,
    status_code=status.HTTP_201_CREATED,
)
def register(
    user_data: RegisterRequest,
    request: Request,
    db: Session = Depends(get_db),
):
    # At most a few new accounts per hour from one network.
    login_guard.check_register_allowed(request)

    existing_user = (
        db.query(User)
        .filter(User.email == user_data.email.lower())
        .first()
    )

    if existing_user:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="An account with this email already exists.",
        )

    user = User(
        email=user_data.email.lower(),
        password_hash=hash_password(
            user_data.password,
        ),
    )

    db.add(user)
    db.flush()

    organization = Organization(
        name=f"TechAIPILOT - {user.email}",
        status="ACTIVE",
    )

    db.add(organization)
    db.flush()

    membership = OrganizationUser(
        organization_id=organization.id,
        user_id=user.id,
        role="OWNER",
    )

    db.add(membership)

    db.commit()
    db.refresh(user)

    access_token = create_access_token(
        user.id,
    )

    return TokenResponse(
        access_token=access_token,
        user=user,
    )


@router.post(
    "/login",
    response_model=LoginResponse,
)
def login(
    login_data: LoginRequest,
    request: Request,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
):
    email = login_data.email.lower()

    # Locked after too many failed attempts for this email or this IP.
    login_guard.check_login_allowed(request, email)

    user = (
        db.query(User)
        .filter(User.email == email)
        .first()
    )

    if not user or not verify_password(
        login_data.password,
        user.password_hash,
    ):
        login_guard.record_login_failure(request, email)

        if user:
            sign_in_log.record_failure(db, user, request, "BAD_PASSWORD")

        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password.",
            headers={
                "WWW-Authenticate": "Bearer",
            },
        )

    # With two-step sign-in the failures are cleared only after the code is right,
    # so repeating the password does not give unlimited tries at the code.
    if not user.two_factor_enabled:
        login_guard.record_login_success(email)

    if not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="This account is inactive.",
        )

    if user.two_factor_enabled:
        return LoginResponse(
            mfa_required=True,
            mfa_token=create_mfa_ticket(user.id),
        )

    return _finish_login(db, user, request, background_tasks)


@router.post(
    "/login/verify",
    response_model=TokenResponse,
)
def login_verify(
    data: LoginVerifyRequest,
    request: Request,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
):
    """Second sign-in step: the code from the authenticator app, or a recovery code."""
    expired = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Your sign-in session expired. Please sign in again.",
        headers={
            "WWW-Authenticate": "Bearer",
        },
    )

    user_id = decode_mfa_ticket(data.mfa_token)

    if user_id is None:
        raise expired

    user = db.query(User).filter(User.id == user_id).first()

    if not user or not user.is_active or not user.two_factor_enabled:
        raise expired

    login_guard.check_login_allowed(request, user.email)

    if two_factor.check_second_factor(db, user, data.code) is None:
        db.rollback()
        login_guard.record_login_failure(request, user.email)
        sign_in_log.record_failure(db, user, request, "BAD_CODE")

        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="That code is not correct.",
            headers={
                "WWW-Authenticate": "Bearer",
            },
        )

    db.commit()
    login_guard.record_login_success(user.email)

    return _finish_login(db, user, request, background_tasks)


def _finish_login(
    db: Session,
    user: User,
    request: Request,
    background_tasks: BackgroundTasks,
) -> TokenResponse:
    event = sign_in_log.record_success(db, user, request)

    if event is not None and event.new_device:
        alert = sign_in_log.prepare_new_device_alert(db, user, event)

        if alert is not None:
            background_tasks.add_task(sign_in_log.send_alert, *alert)

    return TokenResponse(
        access_token=create_access_token(
            user.id,
        ),
        user=user,
    )


def get_current_user(
    credentials: HTTPAuthorizationCredentials = Depends(
        security,
    ),
    db: Session = Depends(get_db),
) -> User:
    user_id = decode_access_token(
        credentials.credentials,
    )

    if user_id is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired authentication token.",
            headers={
                "WWW-Authenticate": "Bearer",
            },
        )

    user = (
        db.query(User)
        .filter(User.id == user_id)
        .first()
    )

    if not user:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="User account not found.",
            headers={
                "WWW-Authenticate": "Bearer",
            },
        )

    if not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="This account is inactive.",
        )

    return user


@router.get(
    "/me",
    response_model=UserResponse,
)
def get_me(
    current_user: User = Depends(get_current_user),
):
    return current_user