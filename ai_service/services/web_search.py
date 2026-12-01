"""
Web search service using DuckDuckGo for real-time medical information.
"""
from duckduckgo_search import DDGS
from typing import List, Dict, Any
from models.schemas import WebSearchResult


class WebSearchService:
    """Web search service for fetching real-time medical information."""
    
    def __init__(self):
        self.ddgs = DDGS()
    
    async def search(
        self,
        query: str,
        max_results: int = 5,
        region: str = "wt-wt"
    ) -> List[WebSearchResult]:
        """
        Search the web for medical information.
        
        Args:
            query: Search query
            max_results: Maximum number of results to return
            region: Region for search (wt-wt for worldwide)
        
        Returns:
            List of search results
        """
        try:
            # Add medical context to query for better results
            medical_query = f"{query} medical health"
            
            results = self.ddgs.text(
                keywords=medical_query,
                region=region,
                safesearch="moderate",
                max_results=max_results
            )
            
            search_results = []
            for result in results:
                search_results.append(WebSearchResult(
                    title=result.get("title", ""),
                    url=result.get("href", ""),
                    snippet=result.get("body", "")
                ))
            
            return search_results
            
        except Exception as e:
            print(f"Web search error: {e}")
            return []
    
    async def search_health_news(self, topic: str, max_results: int = 5) -> List[WebSearchResult]:
        """Search for recent health news on a topic."""
        try:
            news_query = f"{topic} health news latest research"
            
            results = self.ddgs.news(
                keywords=news_query,
                max_results=max_results
            )
            
            search_results = []
            for result in results:
                search_results.append(WebSearchResult(
                    title=result.get("title", ""),
                    url=result.get("url", ""),
                    snippet=result.get("body", "")
                ))
            
            return search_results
            
        except Exception as e:
            print(f"News search error: {e}")
            return []
    
    async def get_treatment_info(self, condition: str, max_results: int = 3) -> List[WebSearchResult]:
        """Search for treatment information about a condition."""
        return await self.search(
            f"{condition} treatment options symptoms causes",
            max_results=max_results
        )
    
    def format_results_for_context(self, results: List[WebSearchResult]) -> str:
        """Format search results as context for LLM."""
        if not results:
            return ""
        
        context_parts = ["Based on recent web search results:"]
        for i, result in enumerate(results, 1):
            context_parts.append(f"\n{i}. {result.title}")
            context_parts.append(f"   {result.snippet}")
            context_parts.append(f"   Source: {result.url}")
        
        return "\n".join(context_parts)


# Singleton instance
_web_search_service = None


def get_web_search_service() -> WebSearchService:
    """Get or create the WebSearchService singleton."""
    global _web_search_service
    if _web_search_service is None:
        _web_search_service = WebSearchService()
    return _web_search_service
