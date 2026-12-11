"""废帧匣。"""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException

from drumcan.routers.deps import open_operator
from drumcan.routers.schemas import PromoteIn
from drumcan.services.scrap_svc import get_scrap, list_scrap, promote_hold

router = APIRouter(prefix="/api/scrap", tags=["scrap"])


@router.get("")
def listing(channel: str | None = None, ctx=Depends(open_operator)):
    return list_scrap(ctx["conn"], channel or None)


@router.get("/{scrap_id}")
def detail(scrap_id: int, ctx=Depends(open_operator)):
    item = get_scrap(ctx["conn"], scrap_id)
    if item is None:
        raise HTTPException(status_code=404, detail="废帧不存在")
    return {"ok": True, "row": item}


@router.post("/{scrap_id}/promote")
def promote(scrap_id: int, body: PromoteIn | None = None, ctx=Depends(open_operator)):
    """drumcan-10 乙路径：rtr_pose 暂扣帧摘掉远程位后单次升册。"""
    clear_remote = True if body is None else bool(body.clear_remote)
    return promote_hold(ctx["conn"], scrap_id, ctx["operator"]["display_name"], clear_remote)
