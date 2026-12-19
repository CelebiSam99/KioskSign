"""Yalnızca sunucuyu başlatır: python -m server"""
import uvicorn

from .config import CFG

if __name__ == "__main__":
    uvicorn.run("server.main:app", host=CFG["host"], port=CFG["port"], log_level="warning")
