"""LPJ pre-audit engines.

The MVP default is a deterministic, transparent heuristic over RAB categories and LPJ
expenses. An IndoBERT adapter placeholder is kept separate and requires optional ML
dependencies from `requirements-ml.txt`.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Protocol

RED_FLAG_KEYWORDS: dict[str, int] = {
    "tunai tanpa nota": 25,
    "hiburan": 25,
    "konsumsi mewah": 25,
    "pinjaman pribadi": 30,
    "uang pelicin": 30,
    "suap": 30,
    "alkohol": 25,
    "karaoke": 25,
    "tanpa bukti": 15,
}

DUPLICATE_EXACT_POINTS = 20
DUPLICATE_DESCRIPTION_POINTS = 10
OUTSIDE_RAB_POINTS = 25
OVER_BUDGET_BASE_POINTS = 15
OVER_BUDGET_MAX_EXTRA_POINTS = 15
TOTAL_OVER_RAB_POINTS = 10
MAX_RISK_SCORE = 100


class AuditEngineUnavailable(RuntimeError):
    """Raised when the configured audit engine cannot be used without extra setup."""


def normalize_text(value: object) -> str:
    """Case-fold and collapse whitespace for deterministic matching."""

    return " ".join(str(value).casefold().split())


def risk_tier_for_score(score: int) -> str:
    if score <= 30:
        return "low"
    if score <= 70:
        return "medium"
    return "high"


@dataclass(frozen=True)
class AuditResult:
    risk_score: int
    risk_tier: str
    findings: list[str] = field(default_factory=list)
    engine_mode: str = "heuristic"


class AuditEngine(Protocol):
    mode: str

    def audit(
        self,
        rab_items: Sequence[Mapping[str, Any]],
        expenses: Sequence[Mapping[str, Any]],
        notes: str | Sequence[str] | None = None,
    ) -> AuditResult: ...


class HeuristicAuditor:
    """Transparent rule-based LPJ auditor focused on mangrove rehabilitation RAB."""

    mode = "heuristic"

    def audit(
        self,
        rab_items: Sequence[Mapping[str, Any]],
        expenses: Sequence[Mapping[str, Any]],
        notes: str | Sequence[str] | None = None,
    ) -> AuditResult:
        points = 0
        findings: list[str] = []

        rab_budgets: dict[str, int] = {}
        rab_labels: dict[str, str] = {}
        rab_descriptions: dict[str, str] = {}
        for item in rab_items:
            category = normalize_text(item.get("category", ""))
            if not category:
                continue
            amount = int(item.get("maxAmount", 0))
            rab_budgets[category] = rab_budgets.get(category, 0) + amount
            rab_labels.setdefault(category, str(item.get("category", "")).strip())
            rab_descriptions[category] = normalize_text(item.get("description", ""))

        spent_by_category: dict[str, int] = {category: 0 for category in rab_budgets}
        seen_exact: dict[tuple[str, int], int] = {}
        seen_description_amounts: dict[str, list[int]] = {}

        for index, expense in enumerate(expenses, start=1):
            description_raw = str(expense.get("description", "")).strip()
            description = normalize_text(description_raw)
            raw_category = expense.get("category")
            expense_amount = int(expense.get("amount", 0))

            category = normalize_text(raw_category) if raw_category else ""
            if not category or category not in rab_budgets:
                inferred = self._infer_category(description, rab_descriptions)
                if inferred is not None:
                    category = inferred

            if category not in rab_budgets:
                points += OUTSIDE_RAB_POINTS
                label = raw_category.strip() if isinstance(raw_category, str) and raw_category.strip() else "-"
                findings.append(
                    f"Item #{index} '{description_raw}' (kategori '{label}') berada di luar kategori RAB "
                    f"rehabilitasi mangrove (+{OUTSIDE_RAB_POINTS} poin)."
                )
            else:
                spent_by_category[category] += expense_amount

            signature = (description, expense_amount)
            if signature in seen_exact:
                points += DUPLICATE_EXACT_POINTS
                findings.append(
                    f"Item #{index} '{description_raw}' menduplikasi item #{seen_exact[signature]} "
                    f"dengan deskripsi dan nominal sama (+{DUPLICATE_EXACT_POINTS} poin)."
                )
            else:
                seen_exact[signature] = index
                prior_amounts = seen_description_amounts.setdefault(description, [])
                if prior_amounts:
                    points += DUPLICATE_DESCRIPTION_POINTS
                    findings.append(
                        f"Item #{index} '{description_raw}' mengulang deskripsi item sebelumnya dengan nominal "
                        f"berbeda ({', '.join(str(a) for a in prior_amounts)} vs {expense_amount}) "
                        f"(+{DUPLICATE_DESCRIPTION_POINTS} poin)."
                    )
                prior_amounts.append(expense_amount)

            for keyword, keyword_points in RED_FLAG_KEYWORDS.items():
                if keyword in description:
                    points += keyword_points
                    findings.append(
                        f"Item #{index} '{description_raw}' memuat red flag '{keyword}' (+{keyword_points} poin)."
                    )

        for category, spent in spent_by_category.items():
            budget = rab_budgets[category]
            if spent > budget and budget > 0:
                over_bps = (spent - budget) * 10_000 // budget
                extra = min(OVER_BUDGET_MAX_EXTRA_POINTS, over_bps // 500)
                penalty = OVER_BUDGET_BASE_POINTS + extra
                points += penalty
                label = rab_labels.get(category, category)
                findings.append(
                    f"Kategori '{label}' melebihi pagu RAB: pengeluaran {spent} vs pagu {budget} "
                    f"(+{penalty} poin)."
                )

        total_budget = sum(rab_budgets.values())
        total_spent = sum(int(expense.get("amount", 0)) for expense in expenses)
        if total_budget > 0 and total_spent > total_budget and not any(
            spent_by_category[c] > rab_budgets[c] for c in spent_by_category
        ):
            points += TOTAL_OVER_RAB_POINTS
            findings.append(
                f"Total pengeluaran {total_spent} melebihi total pagu RAB {total_budget} "
                f"(+{TOTAL_OVER_RAB_POINTS} poin)."
            )

        notes_text = self._flatten_notes(notes)
        if notes_text:
            for keyword, keyword_points in RED_FLAG_KEYWORDS.items():
                if keyword in notes_text:
                    points += keyword_points
                    findings.append(
                        f"Catatan LPJ memuat red flag '{keyword}' (+{keyword_points} poin)."
                    )

        score = min(MAX_RISK_SCORE, points)
        return AuditResult(
            risk_score=score,
            risk_tier=risk_tier_for_score(score),
            findings=findings,
            engine_mode=self.mode,
        )

    @staticmethod
    def _infer_category(description: str, rab_descriptions: Mapping[str, str]) -> str | None:
        for category, rab_description in rab_descriptions.items():
            if category and category in description:
                return category
            if rab_description and (rab_description in description or description in rab_description):
                return category
        return None

    @staticmethod
    def _flatten_notes(notes: str | Sequence[str] | None) -> str:
        if notes is None:
            return ""
        if isinstance(notes, str):
            return normalize_text(notes)
        return normalize_text(" ".join(str(item) for item in notes))


class IndoBertAuditor:
    """Optional IndoBERT adapter placeholder.

    The MVP loader validates optional dependencies and model path, then fails with clear
    guidance rather than silently changing scores. Deployments can replace this class
    with a trained classifier adapter while preserving the `AuditEngine` interface.
    """

    mode = "indobert"

    def __init__(self, model_path: str) -> None:
        if not model_path.strip():
            raise AuditEngineUnavailable(
                "INDOBERT_MODEL_PATH belum diatur; gunakan AUDIT_ENGINE_MODE=heuristic atau isi path model."
            )
        try:
            import transformers  # noqa: F401
        except ImportError as exc:
            raise AuditEngineUnavailable(
                "Engine 'indobert' membutuhkan dependency ML opsional (requirements-ml.txt: torch, transformers). "
                "Gunakan AUDIT_ENGINE_MODE=heuristic untuk mode default."
            ) from exc

        model_dir = Path(model_path).expanduser()
        if not model_dir.exists():
            raise AuditEngineUnavailable(
                "Model IndoBERT tidak ditemukan pada INDOBERT_MODEL_PATH yang dikonfigurasi."
            )

        try:
            from transformers import AutoModelForSequenceClassification, AutoTokenizer

            self._tokenizer = AutoTokenizer.from_pretrained(str(model_dir))
            self._model = AutoModelForSequenceClassification.from_pretrained(str(model_dir))
        except Exception as exc:  # pragma: no cover - optional dependency path
            raise AuditEngineUnavailable(
                "Gagal memuat model IndoBERT dari INDOBERT_MODEL_PATH; periksa artifact model dan dependency ML."
            ) from exc

    def audit(
        self,
        rab_items: Sequence[Mapping[str, Any]],
        expenses: Sequence[Mapping[str, Any]],
        notes: str | Sequence[str] | None = None,
    ) -> AuditResult:
        raise AuditEngineUnavailable(
            "Adapter inferensi IndoBERT belum diaktifkan pada MVP; gunakan AUDIT_ENGINE_MODE=heuristic."
        )


def build_auditor(mode: str, indobert_model_path: str = "") -> AuditEngine:
    normalized = mode.strip().lower()
    if normalized == "heuristic":
        return HeuristicAuditor()
    if normalized == "indobert":
        return IndoBertAuditor(indobert_model_path)
    raise AuditEngineUnavailable(f"Audit engine mode tidak dikenal: {mode}")
