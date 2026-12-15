# 9Router (cổng LLM trung gian OpenAI-compatible) đóng gói để chạy cùng stack dev.
FROM node:24.22.1-slim
ARG NINEROUTER_VERSION=0.5.123
RUN npm install -g 9router@${NINEROUTER_VERSION} && npm cache clean --force
ENV PORT=20128 HOSTNAME=0.0.0.0 NODE_ENV=production HOME=/home/node
WORKDIR /usr/local/lib/node_modules/9router/app
USER node
EXPOSE 20128
CMD ["node", "--dns-result-order=ipv4first", "--max-old-space-size=2048", "custom-server.js"]
