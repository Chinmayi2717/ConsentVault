# ConsentVault
Consent-based sharing of personal details and documents.
Student prototype with made-up data. Organisation verification is simulated.

Features: one-time code connection, per-request approval, expiry and
revocation, document requests, daily request limits, access history.

Tech: React, FastAPI, SQLAlchemy, SQLite, JWT

Run (Python 3.12+): double-click start.bat on windows or sh start.sh on Mac/Linux.
Demo organisations: bank, college, employer, scholarship @demo.test
Demo password: DemoOnly123

(Limitations: uploaded files are not encrypted, login attempts are not
limited, and resident identity is not verified.)
