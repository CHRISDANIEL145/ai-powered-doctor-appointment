"""Async-safe public medical web search helper using DuckDuckGo offloaded to worker threads."""

from __future__ import annotations

import asyncio
import logging
from typing import List

from config import get_settings
from models.schemas import WebSearchResult

logger = logging.getLogger(__name__)


class WebSearchService:
    """Fetches public health search snippets off the main async event loop."""

    def __init__(self) -> None:
        self.settings = get_settings()

    def _search_sync(self, query: str, max_results: int, region: str) -> List[WebSearchResult]:
        from duckduckgo_search import DDGS

        medical_query = f"{query} medical health medlineplus"
        with DDGS() as ddgs:
            raw = list(
                ddgs.text(
                    keywords=medical_query,
                    region=region,
                    safesearch="moderate",
                    max_results=max_results,
                )
            )
        return [
            WebSearchResult(
                title=r.get("title", ""),
                url=r.get("href", ""),
                snippet=r.get("body", ""),
            )
            for r in raw
        ]

    def _search_news_sync(self, topic: str, max_results: int) -> List[WebSearchResult]:
        from duckduckgo_search import DDGS

        news_query = f"{topic} public health clinical update"
        with DDGS() as ddgs:
            raw = list(ddgs.news(keywords=news_query, max_results=max_results))
        return [
            WebSearchResult(
                title=r.get("title", ""),
                url=r.get("url", ""),
                snippet=r.get("body", ""),
            )
            for r in raw
        ]

    async def search(
        self,
        query: str,
        max_results: int = 5,
        region: str = "wt-wt",
    ) -> List[WebSearchResult]:
        if not self.settings.enable_web_search:
            return []
        try:
            return await asyncio.to_thread(self._search_sync, query, max_results, region)
        except Exception as exc:
            logger.warning("Web search failed safely: %s", exc)
            return []

    async def search_health_news(self, topic: str, max_results: int = 5) -> List[WebSearchResult]:
        if not self.settings.enable_web_search:
            return []
        try:
            return await asyncio.to_thread(self._search_news_sync, topic, max_results)
        except Exception as exc:
            logger.warning("Health news search failed safely: %s", exc)
            return []

    def format_results_for_context(self, results: List[WebSearchResult]) -> str:
        if not results:
            return ""
        parts = ["Public web reference snippets (reference only):"]
        for i, result in enumerate(results, 1):
            parts.append(f"\n{i}. {result.title}\n   {result.snippet}\n   Source: {result.url}")
        return "\n".join(parts)


_web_search_service: WebSearchService | None = None


def get_web_search_service() -> WebSearchService:
    global _web_search_service
    if _web_search_service is None:
        _web_search_service = WebSearchService()
    return _web_search_service
