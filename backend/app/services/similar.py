"""
"Have we solved this before?" - finds already-solved tickets that look like a new (or open) one.

Design notes (the why, since this is the part people will want to tune later):

* KNOWLEDGE SOURCE. Only Closed, non-archived tickets that carry a real solution are ever suggested. A
  solution is the explicit `resolution` the support member wrote when closing it; for older tickets that
  predate that field, the last comment written by someone OTHER than the requester is used instead, so
  the feature has useful history on day one instead of starting empty.

* MATCHING. Plain TF-IDF cosine similarity over title + description, with the title counted double (people
  put the real symptom there). No external service, no model download, no per-request cost, works offline,
  and - unlike an opaque embedding - can say *why* it matched (the shared terms), which is what lets a
  support member trust a suggestion. At helpdesk scale (hundreds to a few thousand closed tickets) it runs
  in a few milliseconds.

* A SOFT category prior. A match in the same category counts in full; one from another category is
  discounted, not dropped - people mis-file tickets, and "VPN" can legitimately sit under Network or Software.

* TWO THRESHOLDS. SUGGEST_MIN decides what is worth *showing* (cheap, reversible: a card on the form).
  AUTO_SEND_MIN decides what is worth *pushing* (an email + bell notification) - deliberately higher,
  because an unwanted push costs trust while an unwanted card costs nothing.

* ONE SEAM. Everything outside this file calls `find_similar()` only. Swapping in embeddings or database
  full-text search later means replacing the body of that one function.
"""
from __future__ import annotations

import math
import re
from dataclasses import dataclass, field

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Ticket

SUGGEST_MIN = 0.18       # minimum score to show a suggestion at all
AUTO_SEND_MIN = 0.35     # minimum score of the BEST match to push a notification + email on ticket creation
MIN_SHARED_TERMS = 1     # one strong shared term is enough for a small helpdesk knowledge base
MAX_RESULTS = 3
POOL_SIZE = 500          # most recently closed solved tickets considered per lookup
OTHER_CATEGORY_FACTOR = 0.85
TITLE_WEIGHT = 2
MIN_SOLUTION_CHARS = 10

_STOPWORDS = frozenset("""
a about after again all also am an and any are as at be because been before being but by can could did do does
doing done for from get got had has have having he her here him his how i if in into is it its just me my no not
of off on once only or our out over own same she should so some such than that the their them then there these
they this those through to too under until up very was we were what when where which while who why will with
would you your issue problem please help urgent ticket kindly sir madam hi hello
""".split())
_TOKEN = re.compile(r"[a-z0-9]+")
_SUFFIXES = ("ing", "ers", "er", "ed", "es", "s")


def _stem(word: str) -> str:
    """Tiny suffix stripper: 'printing', 'printer', 'prints' and 'printed' all become 'print'."""
    for suffix in _SUFFIXES:
        if word.endswith(suffix) and len(word) - len(suffix) >= 3:
            return word[: -len(suffix)]
    return word


def tokenize(text: str | None) -> list[str]:
    return [
        _stem(w) for w in _TOKEN.findall((text or "").lower())
        if len(w) > 1 and w not in _STOPWORDS and not w.isdigit()
    ]


def solution_of(t: Ticket) -> tuple[str, str]:
    """(text, source) for a ticket's solution. Always returns something for a Closed ticket.
    source is 'resolution', 'comment', or 'closed' (no recorded solution)."""
    if t.resolution and len(t.resolution.strip()) >= MIN_SOLUTION_CHARS:
        return t.resolution.strip(), "resolution"
    for c in reversed(t.comments):
        if c.author_id != t.raised_by_id and len((c.text or "").strip()) >= MIN_SOLUTION_CHARS:
            return c.text.strip(), "comment"
    return "This issue was resolved by the support team. Open the ticket for details.", "closed"


@dataclass
class SimilarMatch:
    ticket: Ticket
    score: float
    solution: str
    source: str
    matched_terms: list[str] = field(default_factory=list)

    @property
    def resolution_days(self) -> int | None:
        if not self.ticket.closed_at or not self.ticket.created_at:
            return None
        return max(0, (self.ticket.closed_at - self.ticket.created_at).days)


def _vector(title_tokens: list[str], body_tokens: list[str], idf: dict[str, float]) -> dict[str, float]:
    counts: dict[str, int] = {}
    for w in title_tokens:
        counts[w] = counts.get(w, 0) + TITLE_WEIGHT
    for w in body_tokens:
        counts[w] = counts.get(w, 0) + 1
    return {w: (1 + math.log(n)) * idf.get(w, 1.0) for w, n in counts.items()}


def _norm(vec: dict[str, float]) -> float:
    return math.sqrt(sum(v * v for v in vec.values())) or 1.0


def solved_pool(db: Session, exclude_id: int | None = None) -> list[Ticket]:
    stmt = (
        select(Ticket)
        .where(Ticket.status == "Closed", Ticket.is_archived.is_(False))
        .order_by(Ticket.closed_at.desc())
        .limit(POOL_SIZE)
    )
    if exclude_id is not None:
        stmt = stmt.where(Ticket.id != exclude_id)
    return list(db.scalars(stmt).unique().all())


def find_similar(
    db: Session, title: str, description: str, category: str | None = None,
    exclude_id: int | None = None, min_score: float = SUGGEST_MIN, limit: int = MAX_RESULTS,
) -> list[SimilarMatch]:
    """The best already-solved matches for this title/description, strongest first. Never raises on empty
    input or an empty knowledge base - it just returns []."""
    q_title, q_body = tokenize(title), tokenize(description)
    if len(set(q_title) | set(q_body)) < MIN_SHARED_TERMS:
        return []

    candidates = []
    for t in solved_pool(db, exclude_id):
        sol = solution_of(t)
        candidates.append((t, sol, tokenize(t.title), tokenize(t.description)))
    if not candidates:
        return []

    # inverse document frequency over the solved pool: a word found in every ticket ("laptop") says little,
    # a rare one ("bitlocker") says a lot
    n_docs = len(candidates) + 1
    df: dict[str, int] = {}
    for _, _, tt, bt in candidates:
        for w in set(tt) | set(bt):
            df[w] = df.get(w, 0) + 1
    for w in set(q_title) | set(q_body):
        df[w] = df.get(w, 0) + 1
    idf = {w: math.log((n_docs + 1) / (c + 1)) + 1 for w, c in df.items()}

    qv = _vector(q_title, q_body, idf)
    qn = _norm(qv)
    wanted = (category or "").strip().lower()

    scored: list[SimilarMatch] = []
    for t, (text, source), tt, bt in candidates:
        cv = _vector(tt, bt, idf)
        shared = set(qv) & set(cv)
        if len(shared) < MIN_SHARED_TERMS:
            continue
        score = sum(qv[w] * cv[w] for w in shared) / (qn * _norm(cv))
        if wanted and t.category.strip().lower() != wanted:
            score *= OTHER_CATEGORY_FACTOR
        if score >= min_score:
            top = sorted(shared, key=lambda w: qv[w] * cv[w], reverse=True)[:5]
            scored.append(SimilarMatch(t, round(min(score, 1.0), 3), text, source, top))

    scored.sort(key=lambda m: (m.score, m.ticket.id), reverse=True)  # ties: the more recent ticket wins
    return scored[:limit]
