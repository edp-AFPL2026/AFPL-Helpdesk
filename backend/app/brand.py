from app.config import BASE_DIR

COMPANY_NAME = "Aakar Foundry Pvt Ltd"
TICKET_PREFIX = "AF"
TICKET_NUMBER_START = 1000  # first ticket becomes AF-1001
PRIMARY = "#3A609C"
ACCENT = "#D93029"
LOGO_PATH = BASE_DIR / "assets" / "logo.png"


def ticket_code(ticket_id: int) -> str:
    return f"{TICKET_PREFIX}-{TICKET_NUMBER_START + ticket_id}"
