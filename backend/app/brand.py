from app.config import BASE_DIR

COMPANY_NAME = "Aakar Foundry Pvt Ltd"
TICKET_PREFIX = "AF"
TICKET_NUMBER_START = 1000  # first ticket becomes AF-1001
PRIMARY = "#3A609C"
ACCENT = "#D93029"
LOGO_PATH = BASE_DIR / "assets" / "logo.png"


def ticket_code(ticket_id: int) -> str:
    return f"{TICKET_PREFIX}-{TICKET_NUMBER_START + ticket_id}"


ASSET_NUMBER_START = 1000
AMC_NUMBER_START = 1000


def vendor_code(vendor_id: int) -> str:
    return f"VD{vendor_id:03d}"


def asset_tag(asset_id: int) -> str:
    # No company prefix (unlike ticket_code) - asset tags are meant to read as a short, standalone
    # identifier such as "AST-1001", the same way amc_code reads as "AMC-1001".
    return f"AST-{ASSET_NUMBER_START + asset_id}"


def amc_code(contract_id: int) -> str:
    # No company prefix here (unlike ticket_code/asset_tag) - the AMC number is meant to read as a short,
    # standalone identifier such as "AMC-1001", shown to vendors on contract paperwork.
    return f"AMC-{AMC_NUMBER_START + contract_id}"


LICENSE_NUMBER_START = 1000


def license_code(license_id: int) -> str:
    return f"LIC-{LICENSE_NUMBER_START + license_id}"
