from typing import Literal

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.agent.agent import run_agent
from app.db.database import get_db
from app.handlers.auth import get_current_user
from app.models.models import User


router = APIRouter(prefix="/agent", tags=["agent"])


class HistoryItem(BaseModel):
    role: Literal["user", "assistant"]
    content: str = Field(max_length=2000)


class AgentRequest(BaseModel):
    prompt: str = Field(min_length=1, max_length=2000)
    history: list[HistoryItem] = Field(default_factory=list, max_length=20)


@router.post("/chat")
async def chat_with_agent(
    request: AgentRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db)
):
    return await run_agent(
        user_id=current_user.id,
        prompt=request.prompt,
        db=db,
        history=[h.model_dump() for h in request.history]
    )