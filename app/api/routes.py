import uuid

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.api.atlas import router as atlas_router
from app.api.browser_auth import router as browser_auth_router
from app.api.chat import router as chat_router
from app.api.classes import router as classes_router
from app.api.crm import router as crm_router
from app.api.dashboard import router as dashboard_router
from app.api.firebase_auth import router as firebase_router
from app.api.group_work import router as group_router
from app.api.health import router as health_router
from app.api.knowledge import router as knowledge_router
from app.api.max_channel import router as max_router
from app.api.member_access import router as member_access_router
from app.api.password_recovery import router as password_recovery_router
from app.api.portals import router as portals_router
from app.api.schedule import router as schedule_router
from app.api.student_workspace import router as student_workspace_router
from app.api.studio_settings import router as settings_router
from app.api.voice import router as voice_router
from app.core.browser_sessions import (
    clear_browser_session,
    require_same_origin,
    start_browser_session,
)
from app.core.db import get_db
from app.core.security import (
    decode_token,
    hash_password,
    token_pair,
    verify_password,
)
from app.dependencies import StudioAccess, admin_access, current_user, studio_access
from app.models import (
    Membership,
    Organization,
    Role,
    Student,
    User,
)
from app.schemas import (
    LoginRequest,
    MemberRead,
    OrganizationCreate,
    OrganizationMembershipRead,
    OrganizationRead,
    RefreshRequest,
    RegisterRequest,
    StudentCreate,
    StudentRead,
    StudentUpdate,
    TeacherCreate,
    TokenPair,
    UserRead,
)
from app.students import find_student, require_personal_data, student_read
from app.teacher_scope import teacher_scope, teacher_students

router = APIRouter()
router.include_router(atlas_router)
router.include_router(browser_auth_router)
router.include_router(chat_router)
router.include_router(group_router)
router.include_router(classes_router)
router.include_router(crm_router)
router.include_router(dashboard_router)
router.include_router(firebase_router)
router.include_router(health_router)
router.include_router(knowledge_router)
router.include_router(max_router)
router.include_router(member_access_router)
router.include_router(password_recovery_router)
router.include_router(portals_router)
router.include_router(schedule_router)
router.include_router(student_workspace_router)
router.include_router(settings_router)
router.include_router(voice_router)


@router.post("/auth/register", response_model=TokenPair, status_code=status.HTTP_201_CREATED)
async def register(payload: RegisterRequest, request: Request, response: Response, db: AsyncSession = Depends(get_db)):
    if await db.scalar(select(User).where(User.email == payload.email)):
        raise HTTPException(status_code=409, detail="Email is already registered")
    user = User(email=payload.email, password_hash=hash_password(payload.password), full_name=payload.full_name)
    db.add(user)
    await start_browser_session(request, response, db, user, False)
    await db.refresh(user)
    return token_pair(user)


@router.post("/auth/login", response_model=TokenPair)
async def login(payload: LoginRequest, request: Request, response: Response, db: AsyncSession = Depends(get_db)):
    user = await db.scalar(select(User).where(User.email == payload.email))
    if not user or not user.is_active or not verify_password(payload.password, user.password_hash):
        raise HTTPException(status_code=401, detail="Invalid email or password")
    await start_browser_session(request, response, db, user, payload.remember_me)
    return token_pair(user)


@router.post("/auth/refresh", response_model=TokenPair)
async def refresh(payload: RefreshRequest, db: AsyncSession = Depends(get_db)):
    user_id, auth_version, _ = decode_token(payload.refresh_token, expected_type="refresh")
    user = await db.get(User, user_id)
    if not user or not user.is_active:
        raise HTTPException(status_code=401, detail="User is inactive or missing")
    if user.auth_version != auth_version:
        raise HTTPException(status_code=401, detail="Session has been revoked")
    return token_pair(user)


@router.post("/auth/logout", status_code=status.HTTP_204_NO_CONTENT)
async def logout(request: Request, db: AsyncSession = Depends(get_db)) -> Response:
    require_same_origin(request)
    response = Response(status_code=status.HTTP_204_NO_CONTENT)
    await clear_browser_session(request, response, db)
    await db.commit()
    return response


@router.get("/me", response_model=UserRead)
async def me(user: User = Depends(current_user)):
    return user


@router.get("/me/organizations", response_model=list[OrganizationMembershipRead])
async def list_my_organizations(user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    result = await db.execute(
        select(Membership.organization_id, Organization.name, Organization.slug, Membership.role)
        .join(Organization, Organization.id == Membership.organization_id)
        .where(Membership.user_id == user.id)
        .order_by(Organization.name, Organization.id)
    )
    return result.mappings().all()


@router.post("/organizations", response_model=OrganizationRead, status_code=status.HTTP_201_CREATED)
async def create_organization(payload: OrganizationCreate, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    await db.get(User, user.id, with_for_update=True)
    if await db.scalar(select(Organization).where(Organization.slug == payload.slug)):
        raise HTTPException(status_code=409, detail="Organization slug is already used")
    organization = Organization(name=payload.name, slug=payload.slug)
    db.add(organization)
    await db.flush()
    db.add(Membership(user_id=user.id, organization_id=organization.id, role=Role.owner))
    await db.commit()
    await db.refresh(organization)
    return organization


@router.get("/organizations/{organization_id}/members", response_model=list[MemberRead])
async def list_members(access=Depends(admin_access), db: AsyncSession = Depends(get_db)):
    organization, _ = access
    result = await db.execute(select(Membership).options(selectinload(Membership.user)).where(Membership.organization_id == organization.id))
    return result.scalars().all()


@router.post("/organizations/{organization_id}/teachers", response_model=MemberRead, status_code=201)
async def create_teacher(
    payload: TeacherCreate, access: StudioAccess = Depends(admin_access), db: AsyncSession = Depends(get_db),
):
    user = User(email=payload.email.lower(), password_hash=hash_password(payload.password), full_name=payload.full_name)
    membership = Membership(user=user, organization_id=access[0].id, role=Role.teacher)
    db.add(membership)
    try:
        await db.commit()
    except IntegrityError as exc:
        await db.rollback()
        raise HTTPException(409, "Email is already registered") from exc
    return membership


@router.get("/students", response_model=list[StudentRead])
async def list_students(
    organization_id: uuid.UUID,
    limit: int = Query(default=50, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    is_active: bool | None = None,
    access=Depends(studio_access),
    scope: uuid.UUID | None = Depends(teacher_scope),
    db: AsyncSession = Depends(get_db),
):
    organization, membership = access
    query = select(Student).where(Student.organization_id == organization.id)
    if scope:
        query = query.where(Student.id.in_(teacher_students(organization.id, scope)))
    if is_active is not None:
        query = query.where(Student.is_active == is_active)
    result = await db.execute(
        query.order_by(Student.created_at.desc(), Student.id.desc()).offset(offset).limit(limit)
    )
    return [student_read(student, membership.role) for student in result.scalars()]


@router.post("/students", response_model=StudentRead, status_code=status.HTTP_201_CREATED)
async def create_student(organization_id: uuid.UUID, payload: StudentCreate, access=Depends(admin_access), db: AsyncSession = Depends(get_db)):
    organization, membership = access
    student = Student(organization_id=organization.id, **payload.model_dump())
    db.add(student)
    await db.commit()
    await db.refresh(student)
    return student_read(student, membership.role)


@router.get("/students/{student_id}", response_model=StudentRead)
async def get_student(student_id: uuid.UUID, organization_id: uuid.UUID, access=Depends(studio_access), db: AsyncSession = Depends(get_db)):
    organization, membership = access
    return student_read(await find_student(db, organization.id, student_id), membership.role)


@router.patch("/students/{student_id}", response_model=StudentRead)
async def update_student(student_id: uuid.UUID, organization_id: uuid.UUID, payload: StudentUpdate, access=Depends(admin_access), db: AsyncSession = Depends(get_db)):
    organization, membership = access
    student = await find_student(db, organization.id, student_id, lock=True)
    require_personal_data(student)
    for field, value in payload.model_dump(exclude_unset=True).items():
        setattr(student, field, value)
    await db.commit()
    await db.refresh(student)
    return student_read(student, membership.role)
