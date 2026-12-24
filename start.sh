#!/bin/sh
cd "$(dirname "$0")"
[ -d venv ] || python3 -m venv venv
venv/bin/python -m pip install -q -r requirements.txt && venv/bin/python -m uvicorn serve:site
