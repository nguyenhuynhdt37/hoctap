"""Authenticated tombstone for the retired Text-to-SQL API."""
from fastapi import APIRouter, Depends, HTTPException
from app.core.deps import AuthorizationService

router = APIRouter(prefix='/chat-sql', tags=['Chat SQL'], deprecated=True)


@router.api_route('', methods=['GET', 'POST', 'PUT', 'PATCH', 'DELETE'])
@router.api_route('/{path:path}', methods=['GET', 'POST', 'PUT', 'PATCH', 'DELETE'])
async def retired_sql_endpoint(path: str = '', auth: AuthorizationService = Depends(AuthorizationService)):
    await auth.get_current_user()
    raise HTTPException(410, 'Chat SQL cũ đã được thay bằng trợ lý Mây Mây.')
