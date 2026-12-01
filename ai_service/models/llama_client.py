"""
Ollama/Llama 3.2 client for AI inference.
"""
import httpx
from typing import Optional, List, Dict, Any, AsyncGenerator
import json
from config import get_settings

settings = get_settings()


class LlamaClient:
    """Client for interacting with Ollama/Llama 3.2 model."""
    
    def __init__(self, host: str = None, model: str = None):
        self.host = host or settings.ollama_host
        self.model = model or settings.ollama_model
        self.client = httpx.AsyncClient(timeout=120.0)
    
    async def generate(
        self,
        prompt: str,
        system_prompt: Optional[str] = None,
        temperature: float = 0.7,
        max_tokens: int = 2048,
        stream: bool = False
    ) -> str:
        """Generate a response from the model."""
        
        messages = []
        if system_prompt:
            messages.append({"role": "system", "content": system_prompt})
        messages.append({"role": "user", "content": prompt})
        
        payload = {
            "model": self.model,
            "messages": messages,
            "stream": stream,
            "options": {
                "temperature": temperature,
                "num_predict": max_tokens
            }
        }
        
        try:
            response = await self.client.post(
                f"{self.host}/api/chat",
                json=payload
            )
            response.raise_for_status()
            
            if stream:
                return response.text
            else:
                result = response.json()
                return result.get("message", {}).get("content", "")
                
        except httpx.HTTPError as e:
            raise ConnectionError(f"Failed to connect to Ollama: {e}")
    
    async def generate_stream(
        self,
        prompt: str,
        system_prompt: Optional[str] = None,
        temperature: float = 0.7
    ) -> AsyncGenerator[str, None]:
        """Stream a response from the model."""
        
        messages = []
        if system_prompt:
            messages.append({"role": "system", "content": system_prompt})
        messages.append({"role": "user", "content": prompt})
        
        payload = {
            "model": self.model,
            "messages": messages,
            "stream": True,
            "options": {
                "temperature": temperature
            }
        }
        
        async with self.client.stream(
            "POST",
            f"{self.host}/api/chat",
            json=payload
        ) as response:
            async for line in response.aiter_lines():
                if line:
                    try:
                        data = json.loads(line)
                        content = data.get("message", {}).get("content", "")
                        if content:
                            yield content
                    except json.JSONDecodeError:
                        continue
    
    async def chat(
        self,
        messages: List[Dict[str, str]],
        temperature: float = 0.7,
        max_tokens: int = 2048
    ) -> str:
        """Chat with conversation history."""
        
        payload = {
            "model": self.model,
            "messages": messages,
            "stream": False,
            "options": {
                "temperature": temperature,
                "num_predict": max_tokens
            }
        }
        
        try:
            response = await self.client.post(
                f"{self.host}/api/chat",
                json=payload
            )
            response.raise_for_status()
            result = response.json()
            return result.get("message", {}).get("content", "")
            
        except httpx.HTTPError as e:
            raise ConnectionError(f"Failed to connect to Ollama: {e}")
    
    async def check_health(self) -> bool:
        """Check if Ollama is running and model is available."""
        try:
            response = await self.client.get(f"{self.host}/api/tags")
            response.raise_for_status()
            models = response.json().get("models", [])
            model_names = [m.get("name", "").split(":")[0] for m in models]
            return self.model.split(":")[0] in model_names
        except Exception:
            return False
    
    async def get_embeddings(self, text: str) -> List[float]:
        """Get embeddings for text using Ollama."""
        payload = {
            "model": self.model,
            "prompt": text
        }
        
        try:
            response = await self.client.post(
                f"{self.host}/api/embeddings",
                json=payload
            )
            response.raise_for_status()
            return response.json().get("embedding", [])
        except httpx.HTTPError as e:
            raise ConnectionError(f"Failed to get embeddings: {e}")
    
    async def close(self):
        """Close the HTTP client."""
        await self.client.aclose()


# Singleton instance
_llama_client: Optional[LlamaClient] = None


def get_llama_client() -> LlamaClient:
    """Get or create the Llama client singleton."""
    global _llama_client
    if _llama_client is None:
        _llama_client = LlamaClient()
    return _llama_client
