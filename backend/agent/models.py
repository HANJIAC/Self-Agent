"""OpenAI 兼容模型。每次请求获取当前配置，修改后无需重启。"""

from langchain_openai import ChatOpenAI, OpenAIEmbeddings

from ..config import ENDPOINTS, LLM
from ..errors import ServiceError


def chat_model(config: LLM):
    url = config.base_url or ENDPOINTS.get(config.provider)
    if not config.api_key or not url:
        raise ServiceError(409, "请先配置对话模型的 API Key 和服务地址")
    return ChatOpenAI(
        base_url=url,
        api_key=config.api_key,
        model=config.model,
        temperature=0.7,
        timeout=60,
        max_retries=1,
    )


def embeddings(config: LLM):
    connection = config.embedding_connection()
    if not connection:
        raise ServiceError(409, "请先配置嵌入模型，使用独立地址时须单独填写 API Key")
    url, key = connection
    return OpenAIEmbeddings(
        base_url=url,
        api_key=key,
        model=config.embedding.model,
        timeout=60,
        max_retries=1,
        chunk_size=10,
        check_embedding_ctx_length=False,
    )
