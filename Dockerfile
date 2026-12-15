FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PORT=7860 \
    VERICHESS_HOST=0.0.0.0 \
    VERICHESS_ENGINE=/usr/local/bin/stockfish \
    VERICHESS_LIVE_NODES=500000

# Install curl/tar and official Stockfish 18 (SSE4.1+POPCNT for universal x86-64 cloud CPU compatibility)
RUN apt-get update && apt-get install -y --no-install-recommends curl ca-certificates tar && \
    curl -fSL "https://github.com/official-stockfish/Stockfish/releases/download/sf_18/stockfish-ubuntu-x86-64-sse41-popcnt.tar" \
      -o /tmp/stockfish.tar && \
    tar -xf /tmp/stockfish.tar -C /tmp && \
    mv /tmp/stockfish/stockfish-ubuntu-x86-64-sse41-popcnt /usr/local/bin/stockfish && \
    chmod +x /usr/local/bin/stockfish && \
    rm -rf /tmp/stockfish /tmp/stockfish.tar && \
    sh -c 'printf "uci\nquit\n" | /usr/local/bin/stockfish | grep -q "Stockfish"' && \
    apt-get purge -y --auto-remove curl && \
    rm -rf /var/lib/apt/lists/*

# Non-root user for Hugging Face Spaces
RUN useradd -m -u 1000 user
USER user
WORKDIR /home/user/app

COPY --chown=user:user requirements.txt pyproject.toml ./
RUN pip install --no-cache-dir --user -r requirements.txt

COPY --chown=user:user app ./app
COPY --chown=user:user scripts ./scripts
COPY --chown=user:user verichess ./verichess
COPY --chown=user:user data ./data
COPY --chown=user:user judges.json README.md LICENSE ./

ENV PATH="/home/user/.local/bin:${PATH}"
RUN pip install --no-cache-dir --user --no-deps -e .

EXPOSE 7860

CMD ["python", "app/server.py", "--host", "0.0.0.0", "--port", "7860", "--engine", "/usr/local/bin/stockfish"]
