"""
Decides whether an email is a person reporting an IT problem, using a tiny OFFLINE model.

Engine:
  - fastembed + the "all-MiniLM-L6-v2" model (about 100 MB, runs on CPU, no GPU, nothing leaves this server)
    when the optional package is installed (pip install -r requirements-email-ai.txt)
  - otherwise a built-in word-hash fallback (no download, a bit less clever), so the feature always works.

How it decides: the email is compared with two groups of examples:
  problems     = built-in IT-problem sentences + titles/descriptions of your real tickets
  not problems = sales pitches, newsletters, automatic replies
score = (closeness to problems) - (closeness to not-problems). Higher = more likely a real problem.
The emails are never sent anywhere; no AI service is called.
"""
import hashlib
import logging
import math
import re
import threading

from app.config import settings

log = logging.getLogger("helpdesk.classifier")

PROBLEMS = [
    "my computer is not working", "SAP is not working", "I cannot login to my account", "the printer is not printing",
    "internet is very slow", "wifi is not connecting", "my laptop will not start", "the application keeps crashing",
    "I forgot my password and cannot sign in", "outlook is not opening", "email is not sending or receiving",
    "the network is down in our office", "please help, the system shows an error", "need software installed on my pc",
    "cannot access the shared folder", "the screen is blank and the computer is hanging", "VPN is not connecting",
    "my keyboard and mouse are not working", "the server is not responding", "unable to open the file, it shows an error",
    "please fix this issue urgently", "we are facing a problem with the software", "projector in the conference room is not working",
    "need access to a system, please grant permission", "the website is not loading for me",
]
NOT_PROBLEMS = [
    "let us solve it with our product", "we offer the best prices for your business", "limited time offer, buy now and save",
    "book a free demo of our software", "our company provides IT services, please contact us for a quotation",
    "newsletter: top ten trends this month", "unsubscribe from this mailing list", "you have won a prize, click here to claim",
    "invitation to our webinar and conference", "we would like to partner with your company", "special discount on all products",
    "thank you for your order, your invoice is attached", "this is an automatic reply, I am out of the office",
    "delivery status notification, message could not be delivered", "we are the leading provider of solutions, schedule a call",
    "increase your sales with our marketing services", "your subscription will renew, view your receipt",
    "meeting invitation and calendar update", "congratulations, claim your free gift now", "job opportunity, please send your resume",
    "to view this content, open the following url in your browser", "ideas picked for you, see what is trending",
    "someone liked your post, see new activity on your account", "new pins, videos and recommendations for you",
    "your weekly summary and highlights", "follow us on social media", "you have new followers and messages waiting",
    "watch the latest video now", "this screams you, check out these picks", "shop the new collection",
    # thank-you / "it is solved" messages: same topic as a problem, opposite meaning
    "thanks, it is working now, issue resolved", "thank you, the problem is solved", "it works fine now, you can close the ticket",
    "the printer is working again, thanks for your help", "issue fixed, thank you", "all good now, no more issues",
    "thanks for the quick support", "ok noted, thank you", "received, thanks",
    # automatic service notifications: billing, budgets, orders, codes
    "budget notification: your forecasted cost exceeds the budget amount", "your invoice for this month is available",
    "payment received, thank you for your order", "your order has been shipped", "your verification code is 123456",
    "dear customer, please find your account statement attached",
]

_lock = threading.Lock()
_engine = None  # (name, embed_fn)
_cache: dict[str, list[float]] = {}


def _tokens(text: str) -> list[str]:
    return re.findall(r"[a-z0-9]+", text.lower())


def _hash_embed(text: str, dim: int = 512) -> list[float]:
    """Word + word-pair hashing. Not clever, but needs nothing installed."""
    toks = _tokens(text)
    vec = [0.0] * dim
    grams = toks + [f"{a}_{b}" for a, b in zip(toks, toks[1:])]
    for g in grams:
        h = int(hashlib.md5(g.encode(), usedforsecurity=False).hexdigest()[:8], 16)
        vec[h % dim] += 1.0 if "_" not in g else 0.7
    return _norm(vec)


def _norm(vec: list[float]) -> list[float]:
    n = math.sqrt(sum(v * v for v in vec)) or 1.0
    return [v / n for v in vec]


def _get_engine():
    global _engine
    with _lock:
        if _engine is not None:
            return _engine
        try:
            from fastembed import TextEmbedding  # optional, ~100 MB model

            kw = {"cache_dir": settings.embed_cache_dir} if settings.embed_cache_dir else {}
            model = TextEmbedding("sentence-transformers/all-MiniLM-L6-v2", **kw)

            def embed(text: str) -> list[float]:
                return _norm([float(x) for x in next(iter(model.embed([text[:2000]])))])

            _engine = ("MiniLM (offline model)", embed)
        except Exception as e:  # noqa: BLE001 - not installed / not downloaded yet: use the fallback
            log.info("Offline MiniLM model not available (%s); using the built-in word-hash fallback", e)
            _engine = ("built-in word match", _hash_embed)
        log.info("Email classifier engine: %s", _engine[0])
        return _engine


def engine_name() -> str:
    return _get_engine()[0]


def _vec(text: str) -> list[float]:
    key = text[:2000]
    v = _cache.get(key)
    if v is None:
        v = _get_engine()[1](key)
        if len(_cache) > 4000:
            _cache.clear()
        _cache[key] = v
    return v


def _sim(a: list[float], b: list[float]) -> float:
    return sum(x * y for x, y in zip(a, b))


def _top(vec: list[float], examples: list[str], k: int = 3) -> float:
    sims = sorted((_sim(vec, _vec(e)) for e in examples), reverse=True)[:k]
    return sum(sims) / len(sims) if sims else 0.0


def score(text: str, ticket_examples: list[str] | None = None) -> float:
    """Positive = looks like an IT problem report, negative = looks like something else."""
    v = _vec(text)
    return _top(v, PROBLEMS + (ticket_examples or [])) - _top(v, NOT_PROBLEMS)


def suggest_category(text: str, by_category: dict[str, list[str]], names: list[str]) -> str | None:
    """The category whose past tickets are closest to this email; falls back to a name found in the text."""
    v = _vec(text)
    best, best_sim = None, 0.0
    for cat, examples in by_category.items():
        if cat in names and examples:
            s = _top(v, examples, 2)
            if s > best_sim:
                best, best_sim = cat, s
    if best and best_sim > 0.2:
        return best
    low = text.lower()
    for n in names:
        if n.lower() in low:
            return n
    return None
