from typing import Annotated

from fastapi import Depends, Request

from ..runtime import Services


async def services(request: Request) -> Services:
    return request.app.state.services


AppServices = Annotated[Services, Depends(services)]
