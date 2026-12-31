class ServiceError(Exception):
    """可直接展示给调用者的业务错误，不包含第三方异常或用户凭据。"""

    def __init__(self, status: int, detail: str):
        super().__init__(detail)
        self.status = status
        self.detail = detail
