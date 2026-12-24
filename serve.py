# Runs the API and the website together on one address
import threading, webbrowser
from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles
from consent import app as api

site = FastAPI()
site.mount("/api", api)
site.mount("/", StaticFiles(directory="web", html=True))
threading.Timer(2, webbrowser.open, ["http://127.0.0.1:8000"]).start()
