# The AI proxy, and the budget guard with ROLE=guard. Build `dist/` first
# (npm run build -w @play.yaml/ai-proxy): it holds the whole server in one
# file, so the image needs no npm install.
FROM node:22-slim
ENV NODE_ENV=production
WORKDIR /app
COPY --chown=node:node dist/ dist/
USER node
# Cloud Run sets PORT; 8080 is its default.
ENV PORT=8080
EXPOSE 8080
CMD ["node", "dist/server.mjs"]
