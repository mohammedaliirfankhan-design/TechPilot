# TechAIPILOT backend image
# Build context = repository root (so alembic.ini and backend/ are both available)
FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PYTHONPATH=/srv/backend

# libpq is needed by psycopg 3 (if your requirements use psycopg[binary] this is harmless)
RUN apt-get update \
 && apt-get install -y --no-install-recommends libpq5 \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /srv

COPY backend/requirements.txt backend/requirements.txt
RUN pip install --no-cache-dir -r backend/requirements.txt

COPY alembic.ini ./
COPY backend ./backend

EXPOSE 8000

# 1) apply DB migrations, 2) start the API (single worker so background jobs run once)
CMD ["sh", "-c", "alembic upgrade head && uvicorn app.main:app --app-dir backend --host 0.0.0.0 --port 8000 --proxy-headers --forwarded-allow-ips='*'"]
