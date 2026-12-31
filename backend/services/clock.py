"""提醒按运行后端的机器本地时间解析。"""

import re
from datetime import datetime, timedelta

CLOCK = re.compile(
    r"(?P<day>今天|明天|后天)?\s*(?P<period>凌晨|早上|上午|中午|下午|傍晚|晚上)?\s*"
    r"(?P<hour>\d{1,2})(?:[点时](?:(?P<minutes>\d{1,2})分?|(?P<half>半))?"
    r"|[:：](?P<mm>\d{2})(?:[:：](?P<ss>\d{2}))?)"
)


def parse_time(text: str, now: datetime) -> datetime | None:
    """完整日期过期时拒绝。只有未指定日期的时刻可顺延到次日。"""
    text = text.strip()
    for fmt in ("%Y-%m-%d %H:%M", "%Y-%m-%d %H:%M:%S", "%Y-%m-%dT%H:%M:%S", "%Y-%m-%dT%H:%M"):
        try:
            at = datetime.strptime(text, fmt)
            return at if at >= now else None
        except ValueError:
            continue

    match = CLOCK.fullmatch(text)
    if not match:
        return None
    period = match["period"]
    hour = int(match["hour"])
    if period in ("下午", "晚上", "傍晚", "中午") and 1 <= hour < 12:
        hour += 12
    elif period in ("凌晨", "上午", "早上") and hour == 12:
        hour = 0
    minutes = 30 if match["half"] else int(match["minutes"] or match["mm"] or 0)
    try:
        at = now.replace(hour=hour, minute=minutes, second=int(match["ss"] or 0), microsecond=0)
    except ValueError:
        return None
    at += timedelta(days={"明天": 1, "后天": 2}.get(match["day"], 0))
    if at < now:
        return None if match["day"] else at + timedelta(days=1)
    return at
