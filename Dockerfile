FROM node:24-bookworm-slim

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