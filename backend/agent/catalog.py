"""从 OpenAI 兼容服务读取模型 ID。查询不改变正在使用的配置。"""

import httpx

from ..config import ENDPOINTS, Endpoint, LLM, Text
from ..errors import ServiceError


class Discovery(Endpoint):
    provider: Text = "qwen"


def discover(request: Discovery, saved: LLM) -> list[str]:
    url = request.base_url or ENDPOINTS.get(request.provider)
    if not url:
        raise ServiceError(422, "请填写模型服务地址")
    # 只有目标地址完全相同时才能复用本地密钥，禁止携带凭据跟随重定向。
    key = request.api_key.strip()
    if not key and url == (saved.base_url or ENDPOINTS.get(saved.provider)):
        key = saved.api_key.strip()
    if not key:
        raise ServiceError(422, "请为当前服务地址填写 API Key")

    try:
        with httpx.Client(timeout=12, follow_redirects=False) as client:
            return fetch_pages(client, url, key)
    except httpx.TimeoutException:
        raise ServiceError(504, "获取模型超时，请检查网络或稍后重试") from None
    except (httpx.HTTPError, httpx.InvalidURL, ValueError, UnicodeError):
        raise ServiceError(502, "无法读取模型列表，请检查服务地址及接口格式") from None


def fetch_pages(client: httpx.Client, base: str, key: str) -> list[str]:
    ids: set[str] = set()
    cursors: set[str] = set()
    params = {}
    for _ in range(100):
        response = client.get(
            base + "/models",
            headers={"Authorization": f"Bearer {key}"},
            params=params,
        )
        if response.status_code in (401, 403):
            raise ServiceError(502, "服务拒绝访问，请核对 API Key 和模型列表权限")
        if response.status_code == 404:
            raise ServiceError(502, "未找到 /models 接口，请检查服务地址是否需要包含 /v1")
        response.raise_for_status()
        page = response.json()
        rows = page.get("data") if isinstance(page, dict) else None
        if not isinstance(rows, list):
            raise ServiceError(502, "该服务未返回兼容的模型列表")
        for row in rows:
            name = row.get("id") if isinstance(row, dict) else None
            if isinstance(name, str) and name.strip():
                ids.add(name.strip())
        if not page.get("has_more"):
            return sorted(ids, key=str.casefold)
        cursor = page.get("last_id")
        if not isinstance(cursor, str) or not cursor or cursor in cursors:
            break
        cursors.add(cursor)
        params = {"after": cursor}
    raise ServiceError(502, "模型列表分页不完整，请重试或手动添加模型")
