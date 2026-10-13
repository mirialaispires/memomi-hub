FROM node:22-bookworm-slim

# Ferramentas para compilar módulos nativos (better-sqlite3) caso não haja binário pré-compilado
RUN apt-get update \
    && apt-get install -y --no-install-recommends python3 make g++ \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Copia os arquivos de dependências do backend
COPY backend/package*.json ./backend/

# Instala apenas as dependências de produção
RUN cd backend && npm ci --omit=dev

# Copia o backend e o frontend
COPY backend/ ./backend/
COPY html/ ./html/
COPY css/ ./css/
COPY js/ ./js/
COPY assets/ ./assets/

ENV NODE_ENV=production
ENV PORT=3000

EXPOSE 3000

WORKDIR /app/backend

CMD ["npm", "start"]