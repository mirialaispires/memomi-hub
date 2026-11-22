
# Node.js 22 LTS
FROM node:22-bookworm-slim

# Instala ferramentas para compilar better-sqlite3
RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 \
    make \
    g++ \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Copia as dependências do backend
COPY backend/package*.json ./backend/

# Instala as dependências de produção
RUN cd backend && npm ci --omit=dev

# Copia o backend e o frontend
COPY backend/ ./backend/
COPY html/ ./html/
COPY css/ ./css/
COPY js/ ./js/
COPY assets/ ./assets/

# Configura o ambiente
ENV NODE_ENV=production
ENV PORT=3000
ENV PYTHON_BIN=python3

EXPOSE 3000

# Inicia o servidor
WORKDIR /app/backend
CMD ["npm", "start"]
