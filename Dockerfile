FROM node:24-alpine
WORKDIR /app
COPY package.json ./
COPY server ./server
COPY public ./public
ENV NODE_ENV=production HOST=0.0.0.0 PORT=4400 DATA_DIR=/data
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 4400
HEALTHCHECK CMD wget -qO- http://127.0.0.1:4400/healthz || exit 1
CMD ["node", "server/index.js"]
