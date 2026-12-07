FROM node:24-alpine
WORKDIR /app
COPY apps/mock-solcertain/server.js ./
ENV PORT=4100
EXPOSE 4100
USER node
CMD ["node", "server.js"]
