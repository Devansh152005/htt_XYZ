from __future__ import annotations

from dataclasses import dataclass
from typing import Dict, List, Tuple

import spacy
from spacy.language import Language
from spacy.matcher import PhraseMatcher


@dataclass(frozen=True)
class LeadScoreResult:
    score: int
    extracted_keywords: List[str]
    summary: str


class LeadIntelligenceService:
    """NLP scoring engine for lead transcription analysis."""

    def __init__(self, nlp: Language | None = None) -> None:
        self.nlp = nlp or self._load_nlp()

        self.high_intent_phrases = [
            "invest immediately",
            "urgent meeting",
            "high risk appetite",
        ]

        self.product_terms = [
            "SIP",
            "Mutual Fund",
            "AIF",
            "PMS",
            "NFO",
            "Bonds",
            "Equity",
            "ETF",
        ]

        self.intent_docs = [self.nlp.make_doc(text) for text in self.high_intent_phrases]
        self.product_matcher = PhraseMatcher(self.nlp.vocab, attr="LOWER")
        self.product_matcher.add("PRODUCT", [self.nlp.make_doc(term) for term in self.product_terms])

    def calculate_quality_score(self, transcription_text: str) -> Dict[str, object]:
        text = (transcription_text or "").strip()
        if not text:
            return {
                "score": 0,
                "extracted_keywords": [],
                "summary": "No transcription content available for analysis.",
            }

        doc = self.nlp(text)
        score = 0
        extracted: List[str] = []

        money_entities = [ent.text for ent in doc.ents if ent.label_ == "MONEY"]
        if money_entities:
            score += 30
            extracted.extend(money_entities)

        intent_hits = self._intent_similarity_hits(doc)
        if intent_hits:
            score += 20
            extracted.extend(intent_hits)

        product_hits = self._product_hits(doc)
        if product_hits:
            score += len(product_hits) * 10
            extracted.extend(product_hits)

        final_score = max(0, min(100, int(score)))
        summary = self._build_summary(final_score, money_entities, intent_hits, product_hits)
        unique_keywords = list(dict.fromkeys(extracted))

        return {
            "score": final_score,
            "extracted_keywords": unique_keywords,
            "summary": summary,
        }

    def _intent_similarity_hits(self, doc) -> List[str]:
        threshold = 0.72
        hits: List[str] = []
        for phrase, phrase_doc in zip(self.high_intent_phrases, self.intent_docs):
            similarity = doc.similarity(phrase_doc)
            if similarity >= threshold:
                hits.append(phrase)
        return hits

    def _product_hits(self, doc) -> List[str]:
        matches = self.product_matcher(doc)
        spans = [doc[start:end] for _, start, end in matches]
        normalized = {span.text.lower(): span.text for span in spans}
        return list(normalized.values())

    def _build_summary(
        self,
        score: int,
        money_entities: List[str],
        intent_hits: List[str],
        product_hits: List[str],
    ) -> str:
        details: List[str] = []
        if money_entities:
            details.append("capital intent detected")
        if intent_hits:
            details.append("high-intent language matched")
        if product_hits:
            details.append("financial product interest identified")

        signal = ", ".join(details) if details else "limited investment signals"
        tier = "Hot" if score > 80 else "Warm" if score >= 60 else "Cold"
        return f"{tier} lead profile: {signal}."

    @staticmethod
    def _load_nlp() -> Language:
        model_priority: Tuple[str, ...] = ("en_core_web_md", "en_core_web_lg", "en_core_web_sm")
        for model in model_priority:
            try:
                return spacy.load(model)
            except OSError:
                continue
        return spacy.blank("en")
