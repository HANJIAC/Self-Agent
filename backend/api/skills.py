from fastapi import APIRouter, UploadFile

from ..services.skills import SkillInfo, SkillDetail, SkillChange, read_folder
from .dependencies import AppServices

router = APIRouter(prefix="/skills", tags=["技能"])


@router.get("")
def skills(svc: AppServices) -> list[SkillInfo]:
    return svc.skills.all()


@router.get("/{name}")
def detail(name: str, svc: AppServices) -> SkillDetail:
    return svc.skills.detail(name)


@router.post("", status_code=201)
def create(files: list[UploadFile], svc: AppServices) -> SkillInfo:
    return svc.skills.save(read_folder(files))


@router.put("/{name}")
def update(name: str, files: list[UploadFile], svc: AppServices) -> SkillInfo:
    return svc.skills.save(read_folder(files), name)


@router.patch("/{name}")
def enable(name: str, body: SkillChange, svc: AppServices) -> SkillInfo:
    return svc.skills.change(name, body.enabled)


@router.delete("/{name}", status_code=204)
def remove(name: str, svc: AppServices):
    svc.skills.change(name, None)
