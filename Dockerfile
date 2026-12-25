FROM node:20-bookworm-slim

WORKDIR /app

# Copy package files and install production dependencies
COPY package*.json ./
RUN npm ci --omit=dev

# Copy application code and assets
COPY . .

ENV PORT=10000
EXPOSE 10000

CMD ["node", "rag_chatbot.js"]
